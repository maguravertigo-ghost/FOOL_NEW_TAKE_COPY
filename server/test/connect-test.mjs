// Проверка движка фазы 2: скриптовые игроки играют полные партии.
//  1) человек против человека (автоподбор в очереди, роли 0/1)
//  2) человек против серверного бота (8 c ожидания в очереди)
// Запуск: npm run dev (локально) в другом терминале, затем npm test.
// Боевой адрес: WS_URL=wss://fool-online.maguravertigo.workers.dev/ws npm test
import WebSocket from 'ws';

const BASE = process.env.WS_URL || 'ws://127.0.0.1:8787/ws';

const SUITS = ['diamonds', 'hearts', 'clubs', 'spades'];
const RANK_VALUE = {};
['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'].forEach((r, i) => { RANK_VALUE[r] = i + 6; });

const suitOf = (c) => SUITS.find((s) => c.endsWith(s));
const rankOf = (c) => c.slice(0, c.length - suitOf(c).length);
const isTrump = (c, t) => suitOf(c) === t;
function canBeat(card, target, trump) {
  const cs = suitOf(card), ts = suitOf(target);
  const cr = RANK_VALUE[rankOf(card)], tr = RANK_VALUE[rankOf(target)];
  const cT = cs === trump, tT = ts === trump;
  if (cT && !tT) return true;
  if (!cT && tT) return false;
  if (cT && tT) return cr > tr;
  if (cs !== ts) return false;
  return cr > tr;
}
function cheapest(cards, trump) {
  if (!cards.length) return null;
  return [...cards].sort(
    (a, b) => ((isTrump(a, trump) ? 100 : 0) + RANK_VALUE[rankOf(a)])
      - ((isTrump(b, trump) ? 100 : 0) + RANK_VALUE[rankOf(b)]),
  )[0];
}

// Та же эвристика, что у серверного бота, — по персональному снапшоту.
function chooseAction(st) {
  const you = st.you;
  const hand = st.yourHand;
  const trump = st.trumpSuit;
  const defender = 1 - st.attacker;
  if (st.phase === 'A_START') {
    const card = cheapest(hand.filter((c) => !isTrump(c, trump)), trump) || cheapest(hand, trump);
    return card ? { type: 'attack', card } : { type: 'pass' };
  }
  if (st.phase === 'A_ADD') {
    const ranks = new Set();
    for (const p of st.table) { if (p.atk) ranks.add(rankOf(p.atk)); if (p.def) ranks.add(rankOf(p.def)); }
    const cand = hand.filter((c) => ranks.has(rankOf(c)));
    if (cand.length && st.table.length < 6) return { type: 'attack', card: cheapest(cand, trump) };
    return { type: 'pass' };
  }
  if (st.phase === 'A_DUMP') {
    const ranks = new Set();
    for (const p of st.table) { if (p.atk) ranks.add(rankOf(p.atk)); if (p.def) ranks.add(rankOf(p.def)); }
    const cand = hand.filter((c) => ranks.has(rankOf(c)));
    if (cand.length && st.table.length < (st.dumpLimit ?? 6)) {
      return { type: 'attack', card: cheapest(cand, trump), dump: true };
    }
    return { type: 'done' };
  }
  if (st.phase === 'D_ACT' && you === defender) {
    const unb = st.table.filter((p) => p.atk && !p.def);
    if (!st.table.some((p) => p.def) && unb.length) {
      const ranks = new Set(unb.map((p) => rankOf(p.atk)));
      const cand = hand.filter((c) => ranks.has(rankOf(c)));
      const oppCount = st.handCounts[st.attacker] ?? 99;
      if (cand.length && oppCount >= unb.length + 1) {
        return { type: 'translate', card: cheapest(cand, trump) };
      }
    }
    const idx = st.table.findIndex((p) => p.atk && !p.def);
    if (idx >= 0) {
      const beating = hand.filter((c) => canBeat(c, st.table[idx].atk, trump));
      if (beating.length) return { type: 'defense', card: cheapest(beating, trump), pairIdx: idx };
    }
    return { type: 'take' };
  }
  return { type: 'pass' };
}

let failures = 0;
const check = (label, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) failures++;
};

// Один скриптовый игрок: очередь -> комната -> игра до game_over.
function playMatch(name, { expectBot = false, timeoutMs = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const result = { name, moves: 0, matched: null, welcome: null, winnerRole: null, errors: [] };
    let ws = null;
    let version = 0;
    let actedVersion = -1;
    let finished = false;

    const timer = setTimeout(() => {
      if (!finished) { finished = true; reject(new Error(`${name}: timeout`)); }
    }, timeoutMs);

    function openRoom(matched) {
      result.matched = matched;
      ws = new WebSocket(`${BASE}?room=${matched.room}&token=${matched.token}`);
      ws.on('message', onMessage);
      ws.on('error', (e) => { if (!finished) { finished = true; clearTimeout(timer); reject(e); } });
    }

    function onMessage(raw) {
      let msg = null;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!msg) return;

      if (msg.type === 'welcome') {
        result.welcome = msg;
        if (msg.state) handleState(msg.state);
      } else if (msg.type === 'move') {
        result.moves++;
        if (msg.state) handleState(msg.state);
      } else if (msg.type === 'error') {
        result.errors.push(msg.error);
      } else if (msg.type === 'game_over') {
        result.winnerRole = msg.winnerRole;
        finished = true;
        clearTimeout(timer);
        try { ws.close(); } catch { /* noop */ }
        resolve(result);
      }
    }

    function handleState(st) {
      version++;
      const you = result.matched?.you;
      if (you === undefined || you === null) return;
      st.you = you;
      if (st.over) return;
      if (st.move === you && actedVersion !== version) {
        actedVersion = version;
        const action = chooseAction(st);
        ws.send(JSON.stringify({ type: 'move', action }));
      }
    }

    ws = new WebSocket(`${BASE}?queue=1&name=${encodeURIComponent(name)}`);
    ws.on('message', (raw) => {
      let msg = null;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg?.type === 'matched') {
        try { ws.close(); } catch { /* noop */ }
        openRoom(msg);
      }
    });
    ws.on('error', (e) => { if (!finished) { finished = true; clearTimeout(timer); reject(e); } });
  });
}

try {
  console.log('--- Match 1: scripted human vs scripted human (queue pairing) ---');
  const [a, b] = await Promise.all([
    playMatch('Alice').catch((e) => ({ name: 'Alice', error: e.message, moves: 0 })),
    playMatch('Bob').catch((e) => ({ name: 'Bob', error: e.message, moves: 0 })),
  ]);
  check('HH: Alice matched as role 0', a.matched?.you === 0);
  check('HH: Bob matched as role 1', b.matched?.you === 1);
  check('HH: opponents are human', a.matched?.opponent?.bot === false && b.matched?.opponent?.bot === false);
  check('HH: names exchanged', a.matched?.opponent?.name === 'Bob' && b.matched?.opponent?.name === 'Alice');
  check('HH: deal has 36 unique cards', new Set(a.welcome?.deal?.deckCards || []).size === 36);
  check('HH: no move errors (Alice)', (a.errors || []).length === 0);
  check('HH: no move errors (Bob)', (b.errors || []).length === 0);
  const hhWinner = a.winnerRole ?? b.winnerRole;
  check('HH: game over with winner', hhWinner === 0 || hhWinner === 1 || hhWinner === 'draw');
  check('HH: both sides saw same winner', a.winnerRole === b.winnerRole && a.winnerRole !== null);
  check('HH: plenty of moves played', a.moves > 20 && b.moves > 20);
  console.log(`     winnerRole=${hhWinner}, moves=${a.moves}/${b.moves}`);

  console.log('--- Match 2: scripted human vs server bot (queue timeout) ---');
  const c = await playMatch('Carol', { expectBot: true });
  check('HB: matched vs bot', c.matched?.opponent?.bot === true);
  check('HB: no move errors', (c.errors || []).length === 0);
  check('HB: game over with winner', c.winnerRole === 0 || c.winnerRole === 1 || c.winnerRole === 'draw');
  check('HB: plenty of moves played', c.moves > 20);
  console.log(`     winnerRole=${c.winnerRole}, moves=${c.moves}`);
} catch (error) {
  console.error('ERROR', error.message);
  failures++;
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
