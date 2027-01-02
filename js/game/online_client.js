import { ONLINE_WS_BASE } from './constants.js';

const SUITS = ['diamonds', 'hearts', 'clubs', 'spades'];

/** Карта движка -> код протокола вида «10hearts». */
export function cardToCode(data) {
  return `${data.rank}${data.suit}`;
}

/** Код протокола -> данные карты движка. */
export function codeToData(code) {
  for (const suit of SUITS) {
    if (code.endsWith(suit)) {
      return { rank: code.slice(0, code.length - suit.length), suit };
    }
  }
  return { rank: code, suit: '' };
}

/**
 * Транспорт онлайн-матча: очередь автоподбора -> комната -> поток ходов.
 * Сервер (Cloudflare Worker + Durable Objects, папка server/) авторитетен:
 * клиент только шлёт намерения и применяет принятые сервером ходы.
 *
 * События:
 *  - onOwnEcho(action): сервер принял НАШ ход — применить локально.
 *  - onReject(msg): сервер отклонил ход — разблокировать ввод.
 *  - onDisconnect(): сокет комнаты закрылся.
 * Ходы соперника копятся в очереди: pollRemoteAction() забирает очередной.
 */
export class OnlineClient {
  constructor() {
    this.ws = null;
    this.you = null;          // 0 | 1 | 'spectator'
    this.room = null;
    this.opponent = null;     // {name, bot}
    this._remoteQueue = [];
    this._ownEchoHandler = null;
    this._rejectHandler = null;
    this._disconnectHandler = null;
    this._closed = false;
  }

  onOwnEcho(fn) { this._ownEchoHandler = fn; }
  onReject(fn) { this._rejectHandler = fn; }
  onDisconnect(fn) { this._disconnectHandler = fn; }

  hasRemoteAction() { return this._remoteQueue.length > 0; }
  pollRemoteAction() { return this._remoteQueue.shift() || null; }

  sendAction(action) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'move', action }));
    } else {
      console.warn('[online] sendAction while socket closed', action);
    }
  }

  close() {
    this._closed = true;
    try { this.ws?.close(); } catch { /* noop */ }
    this.ws = null;
    this._remoteQueue.length = 0;
  }

  /**
   * Подключение к очереди и переход в комнату.
   * Резолвится welcome-снапшотом комнаты:
   * {you, room, opponent, deckCards, firstAttacker, welcome}
   */
  async connectAndQueue(name, { timeoutMs = 30000, bot = false } = {}) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('online_connect_failed'));
      };
      const timer = setTimeout(() => fail(new Error('online_connect_timeout')), timeoutMs);

      let queueWs = null;
      const openRoom = (matched) => {
        this.room = matched.room;
        this.you = matched.you;
        this.opponent = matched.opponent;
        const ws = new WebSocket(
          `${ONLINE_WS_BASE}?room=${encodeURIComponent(matched.room)}`
          + `&token=${encodeURIComponent(matched.token)}`,
        );
        this.ws = ws;
        ws.onmessage = (ev) => this._onRoomMessage(ev, (welcome) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({
            you: matched.you,
            room: matched.room,
            opponent: matched.opponent,
            deckCards: welcome.deal?.deckCards || [],
            firstAttacker: welcome.deal?.firstAttacker
              ?? welcome.state?.firstAttacker ?? 0,
            welcome,
          });
        });
        ws.onerror = () => fail(new Error('online_room_ws_error'));
        ws.onclose = () => {
          if (this._closed) return;
          if (!settled) fail(new Error('online_room_closed'));
          else this._disconnectHandler?.();
        };
      };

      queueWs = new WebSocket(
        `${ONLINE_WS_BASE}?queue=1&name=${encodeURIComponent(name || 'Player')}`
        + (bot ? '&bot=1' : ''),
      );
      this.ws = queueWs;
      queueWs.onmessage = (ev) => {
        let msg = null;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg?.type === 'matched') {
          const q = queueWs;
          queueWs = null;
          try { q.close(); } catch { /* noop */ }
          openRoom(msg);
        }
      };
      queueWs.onerror = () => fail(new Error('online_queue_ws_error'));
    });
  }

  _onRoomMessage(ev, onWelcome) {
    let msg = null;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (!msg) return;

    switch (msg.type) {
      case 'welcome':
        onWelcome?.(msg);
        break;
      case 'move': {
        const action = { ...(msg.action || {}) };
        if (msg.actor === this.you) {
          this._ownEchoHandler?.(action);
        } else {
          this._remoteQueue.push(action);
        }
        break;
      }
      case 'error':
        console.warn('[online] move rejected', msg.error);
        this._rejectHandler?.(msg);
        break;
      case 'peer_left':
        console.info('[online] peer left', msg.role);
        break;
      case 'game_over':
        console.info('[online] game over, winnerRole=', msg.winnerRole);
        break;
      default:
        break;
    }
  }
}
