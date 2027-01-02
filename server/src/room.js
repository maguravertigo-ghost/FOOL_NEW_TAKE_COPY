// Комната игры 1 на 1 (Durable Object, WebSocket Hibernation API).
//
// ФАЗА 1 (текущая): только слой соединения.
//   - первый подключившийся — role 0, второй — role 1, остальные — spectator
//   - события: welcome / peer_joined / peer_left / ping->pong / relay
// ФАЗА 2 (следующая): авторитетная игровая логика — сервер держит колоду,
// обе руки (клиентам отправляются только свои карты) и проверяет каждый ход.

function safeSend(ws, payload) {
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    /* сокет уже закрыт — молча пропускаем */
  }
}

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    // TODO(phase2): состояние партии (deck, hands, trump, phase) в SQLite storage DO.
  }

  async fetch(request) {
    const url = new URL(request.url);
    const room = (url.searchParams.get('room') || '').toUpperCase();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    const peers = this.ctx.getWebSockets();
    const role = peers.length <= 1 ? 0 : peers.length === 2 ? 1 : 'spectator';
    server.serializeAttachment({ room, role, joinedAt: Date.now() });

    safeSend(server, { type: 'welcome', room, role, peers: peers.length });
    this._broadcast({ type: 'peer_joined', room, role, peers: peers.length }, server);

    return new Response(null, { status: 101, webSocket: client });
  }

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

    // В фазе 1 любые прочие сообщения просто пересылаются второму игроку.
    const attach = ws.deserializeAttachment() || {};
    this._broadcast(
      { type: 'relay', from: attach.role ?? null, payload: data },
      ws,
    );
  }

  async webSocketClose(ws, code, reason, wasClean) {
    const attach = ws.deserializeAttachment() || {};
    this._broadcast(
      { type: 'peer_left', role: attach.role ?? null, code: code ?? null },
      ws,
    );
    // TODO(phase2): пометить партию прерванной, дать reconnect-окно.
  }

  async webSocketError(ws, error) {
    console.warn('[room] websocket error', error);
  }

  _broadcast(payload, except = null) {
    const text = JSON.stringify(payload);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except) continue;
      try {
        socket.send(text);
      } catch {
        /* сокет уже закрыт — молча пропускаем */
      }
    }
  }
}
