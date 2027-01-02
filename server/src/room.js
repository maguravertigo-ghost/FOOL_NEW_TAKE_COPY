// Комнаты «Дурак от Джокера» 1 на 1 (Durable Object, WebSocket Hibernation).
//
// Фаза 2: сервер — авторитетный движок переводного режима.
//   - Сервер тасует колоду, раздаёт руки, монеткой выбирает первого ходящего.
//   - Клиент шлёт только намерения ({type:'move', action}); сервер проверяет
//     ход по правилам клиентского движка (js/game/game_session.js +
//     js/game/rules.js), применяет и рассылает принятый ход обоим вместе
//     с персональным снапшотом состояния (свои карты — всегда своими,
//     чужая рука — только количеством; полная колода deckCards шлётся один
//     раз в welcome — клиентский движок строит по ней свою зеркальную колоду).
//   - Противник может быть человеком (автоподбор через очередь '__queue__')
//     или серверным ботом (практика/тестирование): если за 8 секунд в очередь
//     никто не пришёл, комната создаётся против бота.
//   - Ходы бота планируются через setAlarm, ходы комнаты персистятся
//     в storage DO и переживают рестарт изолята.
//
// Протокол (JSON):
//   C->S  {type:'move', action:{type:'attack'|'defense'|'translate'|'pass'|'take'|'done', card?, pairIdx?, dump?}}
//   C->S  {type:'ping', ts}
//   S->C  {type:'waiting', players}                       (очередь)
//   S->C  {type:'matched', room, token, you, opponent}    (очередь -> переподключение в комнату)
//   S->C  {type:'welcome', room, role, opponent, deal?, state}
//   S->C  {type:'move', actor, action, state}             (принятый ход + персональный снапшот)
//   S->C  {type:'error', error, action}                   (ход отклонён, только отправителю)
//   S->C  {type:'peer_joined'|'peer_left', role}
//   S->C  {type:'game_over', winnerRole, state}

const SUITS = ['diamonds', 'hearts', 'clubs', 'spades'];
const RANKS = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const RANK_VALUE = {};
RANKS.forEach((r, i) => { RANK_VALUE[r] = i + 6; });

const QUEUE_NAME = '__queue__';
const QUEUE_BOT_TIMEOUT_MS = 8000;
const BOT_DELAY_MS = [350, 900];

function suitOf(code) {
  for (const s of SUITS) if (code.endsWith(s)) return s;
  return null;
}
function rankOf(code) {
  const s = suitOf(code);
  return s ? code.slice(0, code.length - s.length) : code;
}
function isTrump(code, trumpSuit) {
  return suitOf(code) === trumpSuit;
}
// Зеркалит js/game/rules.js canBeat.
function canBeat(card, target, trumpSuit) {
  if (!target) return true;
  const cs = suitOf(card), ts = suitOf(target);
  const cr = RANK_VALUE[rankOf(card)], tr = RANK_VALUE[rankOf(target)];
  const cT = cs === trumpSuit, tT = ts === trumpSuit;
  if (cT && !tT) return true;
  if (!cT && tT) return false;
  if (cT && tT) return cr > tr;
  if (cs !== ts) return false;
  return cr > tr;
}
function tableRanks(table) {
  const s = new Set();
  for (const p of table) {
    if (p.atk) s.add(rankOf(p.atk));
    if (p.def) s.add(rankOf(p.def));
  }
  return s;
}
function unbeatenPairs(state) {
  return state.table.filter((p) => p.atk && !p.def);
}
function drawCard(state) {
  if (state.stock.length > 0) return state.stock.shift();
  if (!state.trumpTaken) {
    state.trumpTaken = true;
    return state.trumpCard;
  }
  return null;
}
// Зеркалит _checkImmediateEnd/_checkGameEnd клиентского движка:
// конец при пустой колоде (без учёта ещё не взятой козырной карты).
function checkEnd(state) {
  if (state.stock.length > 0) return null;
  const p0 = state.hands[0].length;
  const p1 = state.hands[1].length;
  if (p0 === 0 && p1 === 0) return 'draw';
  if (p0 === 0) return 0;
  if (p1 === 0) return 1;
  return null;
}

function finishGame(state, winnerRole) {
  state.over = { winnerRole };
  state.phase = 'END';
}

function endRound(state, kind) {
  // Как в клиенте: сначала немедленная проверка завершения.
  const immediate = checkEnd(state);
  if (immediate !== null) {
    finishGame(state, immediate);
    return;
  }

  const defender = 1 - state.attacker;
  if (kind === 'discard') {
    state.firstMove = defender;
  } else {
    // take: карты стола уходят защитнику; первым ходит текущий атакующий
    for (const pair of state.table) {
      if (pair.atk) state.hands[defender].push(pair.atk);
      if (pair.def) state.hands[defender].push(pair.def);
    }
    state.firstMove = state.attacker;
  }

  state.table = [];
  state.dumpLimit = null;

  // Добор: сначала атакующий прошедшего раунда, затем защитник.
  const order = [state.attacker, defender];
  for (const who of order) {
    while (state.hands[who].length < 6) {
      const card = drawCard(state);
      if (!card) break;
      state.hands[who].push(card);
    }
  }

  const winner = checkEnd(state);
  if (winner !== null) {
    finishGame(state, winner);
    return;
  }

  state.n += 1;
  state.attacker = state.firstMove;
  state.move = state.attacker;
  state.phase = 'A_START';
}

// Применяет проверенный ход. Возвращает null при успехе или код ошибки.
function applyAction(state, actor, action) {
  const defender = 1 - state.attacker;
  const hand = state.hands[actor];

  switch (action?.type) {
    case 'attack': {
      const card = action.card;
      const idx = hand.indexOf(card);
      if (idx < 0) return 'card_not_in_hand';
      if (state.table.length >= 6) return 'table_full';
      if (actor !== state.attacker) return 'not_attacker';
      if (state.phase === 'A_START') {
        // ок — любая карта
      } else if (state.phase === 'A_ADD' || state.phase === 'A_DUMP') {
        if (!tableRanks(state.table).has(rankOf(card))) return 'rank_not_on_table';
      } else {
        return 'wrong_phase';
      }
      if (state.phase !== 'A_DUMP' && state.hands[defender].length === 0) {
        return 'defender_empty';
      }

      hand.splice(idx, 1);
      state.table.push({ atk: card, def: null });

      if (state.phase === 'A_DUMP') {
        if (state.table.length >= 6 || (state.dumpLimit !== null && state.table.length >= state.dumpLimit)) {
          endRound(state, 'take');
        }
        // иначе остаёмся в A_DUMP, ход по-прежнему за атакующим
        return null;
      }

      state.phase = 'D_ACT';
      state.move = defender;
      return null;
    }

    case 'defense': {
      if (actor !== defender) return 'not_defender';
      if (state.phase !== 'D_ACT') return 'wrong_phase';
      const pair = state.table[action.pairIdx];
      if (!pair || pair.def) return 'pair_unavailable';
      const card = action.card;
      const idx = hand.indexOf(card);
      if (idx < 0) return 'card_not_in_hand';
      if (!canBeat(card, pair.atk, state.trumpSuit)) return 'cannot_beat';

      hand.splice(idx, 1);
      pair.def = card;

      const stillUnbeaten = unbeatenPairs(state).length > 0;
      if (!stillUnbeaten) {
        const immediate = checkEnd(state);
        if (immediate !== null) {
          finishGame(state, immediate);
          return null;
        }
        if (state.hands[defender].length === 0 || state.table.length >= 6) {
          endRound(state, 'discard');
          return null;
        }
        state.phase = 'A_ADD';
        state.move = state.attacker;
      }
      // при stillUnbeaten — продолжаем в D_ACT тем же защитником
      return null;
    }

    case 'translate': {
      if (actor !== defender) return 'not_defender';
      if (state.phase !== 'D_ACT') return 'wrong_phase';
      const card = action.card;
      const idx = hand.indexOf(card);
      if (idx < 0) return 'card_not_in_hand';
      if (state.table.some((p) => p.def)) return 'table_has_defense';
      const unb = unbeatenPairs(state);
      if (!unb.some((p) => rankOf(p.atk) === rankOf(card))) return 'rank_mismatch';
      const newDefender = state.attacker;
      if (state.hands[newDefender].length < unb.length + 1) return 'not_enough_cards';

      hand.splice(idx, 1);
      state.table.push({ atk: card, def: null });
      state.attacker = actor;
      state.move = newDefender;
      state.phase = 'D_ACT';
      return null;
    }

    case 'take': {
      if (actor !== defender) return 'not_defender';
      if (state.phase !== 'D_ACT') return 'wrong_phase';
      const covered = state.table.filter((p) => p.def).length;
      state.dumpLimit = Math.min(6, covered + state.hands[defender].length);
      state.phase = 'A_DUMP';
      state.move = state.attacker;
      if (state.hands[state.attacker].length === 0 || state.table.length >= 6) {
        endRound(state, 'take');
      }
      return null;
    }

    case 'pass': {
      if (actor !== state.attacker) return 'not_attacker';
      if (state.phase !== 'A_ADD') return 'wrong_phase';
      endRound(state, 'discard');
      return null;
    }

    case 'done': {
      if (actor !== state.attacker) return 'not_attacker';
      if (state.phase !== 'A_DUMP') return 'wrong_phase';
      endRound(state, 'take');
      return null;
    }

    default:
      return 'unknown_action';
  }
}

function sortKey(code, trumpSuit) {
  return (isTrump(code, trumpSuit) ? 100 : 0) + RANK_VALUE[rankOf(code)];
}
function cheapest(cards, trumpSuit) {
  if (!cards.length) return null;
  return [...cards].sort((a, b) => sortKey(a, trumpSuit) - sortKey(b, trumpSuit))[0];
}

// Простая эвристика серверного бота (практика/тестирование).
function botChooseAction(state, role) {
  const hand = state.hands[role];
  const trump = state.trumpSuit;
  const defender = 1 - state.attacker;

  if (state.phase === 'A_START') {
    const card = cheapest(hand.filter((c) => !isTrump(c, trump)), trump)
      || cheapest(hand, trump);
    return card ? { type: 'attack', card } : { type: 'pass' };
  }

  if (state.phase === 'A_ADD') {
    const ranks = tableRanks(state.table);
    const cand = hand.filter((c) => ranks.has(rankOf(c)));
    if (cand.length && state.table.length < 6) {
      return { type: 'attack', card: cheapest(cand, trump) };
    }
    return { type: 'pass' };
  }

  if (state.phase === 'A_DUMP') {
    const ranks = tableRanks(state.table);
    const limit = state.dumpLimit ?? 6;
    const cand = hand.filter((c) => ranks.has(rankOf(c)));
    if (cand.length && state.table.length < limit) {
      return { type: 'attack', card: cheapest(cand, trump), dump: true };
    }
    return { type: 'done' };
  }

  if (state.phase === 'D_ACT' && role === defender) {
    // Перевод: на столе нет защит, ранг совпадает, у атакующего хватает карт.
    const unb = unbeatenPairs(state);
    if (!state.table.some((p) => p.def) && unb.length > 0) {
      const ranks = new Set(unb.map((p) => rankOf(p.atk)));
      const cand = hand.filter((c) => ranks.has(rankOf(c)));
      if (cand.length && state.hands[state.attacker].length >= unb.length + 1) {
        return { type: 'translate', card: cheapest(cand, trump) };
      }
    }
    // Отбой первой неотбитой пары самой дешёвой подходящей картой.
    const pairIdx = state.table.findIndex((p) => p.atk && !p.def);
    if (pairIdx >= 0) {
      const target = state.table[pairIdx].atk;
      const beating = hand.filter((c) => canBeat(c, target, trump));
      if (beating.length) {
        return { type: 'defense', card: cheapest(beating, trump), pairIdx };
      }
    }
    return { type: 'take' };
  }

  return { type: 'pass' };
}

function safeSend(ws, payload) {
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    /* сокет уже закрыт */
  }
}

function randomToken() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this._isQueue = ctx?.id?.name === QUEUE_NAME;
    this._state = null;
    this._loaded = false;
  }

  async _loadState() {
    if (!this._loaded) {
      this._state = (await this.ctx.storage.get('match')) || null;
      this._loaded = true;
    }
    return this._state;
  }

  async _saveState() {
    await this.ctx.storage.put('match', this._state);
  }

  // Создаёт матч. Вызывается очередью через внутренний fetch /___create
  // (классический DO без RPC: stub.fetch на собственный DO).
  async createMatch(config) {
    const existing = await this._loadState();
    if (existing) return { room: existing.code, exists: true };

    const cards = [];
    for (const suit of SUITS) for (const rank of RANKS) cards.push(`${rank}${suit}`);
    // Fisher–Yates
    for (let i = cards.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    const popOrder = [...cards].reverse(); // порядок взятия карточной колодой клиента (pop с конца)
    const trumpCard = popOrder[0];
    const hands = [popOrder.slice(1, 7), popOrder.slice(7, 13)];
    const stock = popOrder.slice(13);
    const firstAttacker = Math.random() < 0.5 ? 0 : 1; // монетка сервера

    this._state = {
      code: config.code,
      mode: config.mode || 'perevodnoy',
      players: config.players, // [{name, token, bot}]
      hands,
      stock,
      trumpCard,
      trumpSuit: suitOf(trumpCard),
      trumpTaken: false,
      deckCards: cards,
      table: [],
      phase: 'A_START',
      attacker: firstAttacker,
      move: firstAttacker,
      firstAttacker,
      firstMove: firstAttacker,
      dumpLimit: null,
      n: 1,
      over: null,
    };
    this._loaded = true;
    await this._saveState();
    this._maybeScheduleBot();
    return { room: config.code, exists: false };
  }

  _snapshotFor(role) {
    const s = this._state;
    if (!s) return null;
    const isPlayer = role === 0 || role === 1;
    return {
      type: 'state',
      room: s.code,
      round: s.n,
      phase: s.phase,
      attacker: s.attacker,
      move: s.move,
      firstAttacker: s.firstAttacker,
      table: s.table.map((p) => ({ atk: p.atk, def: p.def })),
      trumpSuit: s.trumpSuit,
      stock: s.stock.length + (s.trumpTaken ? 0 : 1),
      yourHand: isPlayer ? [...s.hands[role]] : [],
      handCounts: [s.hands[0].length, s.hands[1].length],
      dumpLimit: s.dumpLimit,
      over: s.over,
    };
  }

  _opponentOf(role) {
    const s = this._state;
    if (!s) return null;
    if (role === 0 || role === 1) {
      const p = s.players[1 - role];
      return { name: p.name, bot: !!p.bot };
    }
    return null;
  }

  _broadcastMove(actor, action) {
    for (const ws of this.ctx.getWebSockets()) {
      const attach = ws.deserializeAttachment() || {};
      const role = attach.role;
      safeSend(ws, {
        type: 'move',
        actor,
        action,
        state: this._snapshotFor(role),
      });
    }
    if (this._state?.over) {
      for (const ws of this.ctx.getWebSockets()) {
        safeSend(ws, {
          type: 'game_over',
          winnerRole: this._state.over.winnerRole,
          state: this._snapshotFor(ws.deserializeAttachment()?.role),
        });
      }
    }
  }

  _maybeScheduleBot() {
    const s = this._state;
    if (!s || s.over) return;
    const botRole = s.players.findIndex((p) => p.bot);
    if (botRole >= 0 && s.move === botRole && s.phase !== 'END') {
      const delay = BOT_DELAY_MS[0]
        + Math.random() * (BOT_DELAY_MS[1] - BOT_DELAY_MS[0]);
      this.ctx.storage.setAlarm(Date.now() + delay).catch(() => {});
    }
  }

  _applyMove(role, action) {
    const s = this._state;
    if (!s || s.over) return 'game_already_over';
    if (s.move !== role) return 'not_your_turn';
    const error = applyAction(s, role, action);
    if (error) return error;
    this._saveState().catch(() => {});
    this._broadcastMove(role, action);
    this._maybeScheduleBot();
    return null;
  }

  async alarm() {
    if (this._isQueue) {
      await this._queueAlarm();
      return;
    }
    const state = await this._loadState();
    if (!state || state.over) return;
    const botRole = state.players.findIndex((p) => p.bot);
    if (botRole >= 0 && state.move === botRole && state.phase !== 'END') {
      const action = botChooseAction(state, botRole);
      this._applyMove(botRole, action);
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/___create' && request.method === 'POST') {
      const config = await request.json();
      const result = await this.createMatch(config);
      return new Response(JSON.stringify(result), {
        headers: { 'content-type': 'application/json' },
      });
    }
    if (this._isQueue || url.searchParams.has('queue')) {
      return this._queueFetch(request, url);
    }
    return this._roomFetch(request, url);
  }

  async _roomFetch(request, url) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response(JSON.stringify({ ok: false, error: 'websocket_upgrade_required' }), {
        status: 426, headers: { 'content-type': 'application/json' },
      });
    }
    const state = await this._loadState();
    if (!state) {
      return new Response(JSON.stringify({ ok: false, error: 'room_not_found' }), {
        status: 404, headers: { 'content-type': 'application/json' },
      });
    }

    const code = state.code;
    const token = url.searchParams.get('token') || '';
    let role = 'spectator';
    for (let i = 0; i < 2; i++) {
      if (token && state.players[i].token === token) role = i;
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [`room:${code}`]);
    server.serializeAttachment({ room: code, role, joinedAt: Date.now() });

    const welcome = {
      type: 'welcome',
      room: code,
      role,
      you: role,
      opponent: this._opponentOf(role),
      state: this._snapshotFor(role),
    };
    if (role === 0 || role === 1) {
      // Полная колода один раз: клиентский движок строит по ней зеркальную
      // колоду (тасуется сервером, pop-порядок совпадает с серверным).
      welcome.deal = {
        deckCards: state.deckCards,
        trumpCard: state.trumpCard,
        yourHand: [...state.hands[role]],
        firstAttacker: state.firstAttacker,
      };
    }
    safeSend(server, welcome);
    this._broadcastSimple({ type: 'peer_joined', role }, server);

    return new Response(null, { status: 101, webSocket: client });
  }

  _broadcastSimple(payload, except = null) {
    const text = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try { ws.send(text); } catch { /* закрыт */ }
    }
  }

  // ---------------- Очередь автоподбора ----------------

  async _queueFetch(request, url) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response(JSON.stringify({ ok: false, error: 'websocket_upgrade_required' }), {
        status: 426, headers: { 'content-type': 'application/json' },
      });
    }
    const name = (url.searchParams.get('name') || 'Player').slice(0, 32);

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, ['queue']);
    server.serializeAttachment({ name, queuedAt: Date.now() });

    const queued = this.ctx.getWebSockets('queue');
    safeSend(server, { type: 'waiting', players: queued.length });

    // Явный выбор «играть с ботом» из лобби: матч с ботом сразу, человека
    // из очереди при этом не трогаем (он дождётся обычного соперника/таймаута).
    if (url.searchParams.get('bot') === '1') {
      await this._pairFromQueue(server, null);
    } else if (queued.length >= 2) {
      await this._pairFromQueue(queued[0], queued[1]);
    } else {
      this.ctx.storage.setAlarm(Date.now() + QUEUE_BOT_TIMEOUT_MS).catch(() => {});
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async _pairFromQueue(wsA, wsB) {
    const code = randomRoomCode();
    const tokenA = randomToken();
    const attA = wsA.deserializeAttachment() || {};
    const players = [{ name: attA.name || 'Player', token: tokenA, bot: false }];
    let tokenB = null;
    let nameB = 'BOT';
    let botB = true;
    if (wsB) {
      tokenB = randomToken();
      const attB = wsB.deserializeAttachment() || {};
      nameB = attB.name || 'Player';
      botB = false;
      players.push({ name: nameB, token: tokenB, bot: false });
    } else {
      players.push({ name: 'BOT', token: randomToken(), bot: true });
    }

    const stub = this.env.ROOMS.get(this.env.ROOMS.idFromName(code));
    const created = await stub.fetch('https://room.internal/___create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, mode: 'perevodnoy', players }),
    });
    if (!created.ok) {
      throw new Error(`createMatch failed: ${created.status}`);
    }

    safeSend(wsA, {
      type: 'matched', room: code, token: tokenA, you: 0,
      opponent: { name: nameB, bot: botB },
    });
    try { wsA.close(1000, 'matched'); } catch { /* noop */ }

    if (wsB) {
      safeSend(wsB, {
        type: 'matched', room: code, token: tokenB, you: 1,
        opponent: { name: attA.name || 'Player', bot: false },
      });
      try { wsB.close(1000, 'matched'); } catch { /* noop */ }
    }

    if (this.ctx.getWebSockets('queue').length === 0) {
      this.ctx.storage.deleteAlarm().catch(() => {});
    }
  }

  async _queueAlarm() {
    const queued = this.ctx.getWebSockets('queue');
    if (queued.length >= 2) {
      await this._pairFromQueue(queued[0], queued[1]);
    } else if (queued.length === 1) {
      // Никто не пришёл за таймаут — играем против серверного бота.
      await this._pairFromQueue(queued[0], null);
    }
  }

  // ---------------- Сообщения сокетов ----------------

  async webSocketMessage(ws, message) {
    let data = null;
    try {
      data = JSON.parse(message);
    } catch {
      safeSend(ws, { type: 'error', error: 'invalid_json' });
      return;
    }

    if (data?.type === 'ping') {
      safeSend(ws, { type: 'pong', ts: data.ts ?? null });
      return;
    }

    if (this._isQueue) return; // в очереди ходов нет

    if (data?.type === 'move') {
      const state = await this._loadState();
      if (!state) {
        safeSend(ws, { type: 'error', error: 'room_not_found' });
        return;
      }
      const attach = ws.deserializeAttachment() || {};
      const role = attach.role;
      if (role !== 0 && role !== 1) {
        safeSend(ws, { type: 'error', error: 'spectator_cannot_move', action: data.action?.type });
        return;
      }
      const error = this._applyMove(role, data.action);
      if (error) {
        safeSend(ws, { type: 'error', error, action: data.action?.type });
      }
      return;
    }
  }

  async webSocketClose(ws, code, reason, wasClean) {
    if (this._isQueue) return;
    const attach = ws.deserializeAttachment() || {};
    this._broadcastSimple({ type: 'peer_left', role: attach.role ?? null, code: code ?? null }, ws);
  }

  async webSocketError(ws, error) {
    console.warn('[room] websocket error', error);
  }
}
