import { Room } from './room.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Код комнаты: 4–8 символов, латиница/цифры, регистр не важен.
function normalizeRoom(raw) {
  if (!raw) return null;
  const room = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return room.length >= 4 && room.length <= 8 ? room : null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/' || url.pathname === '/health') {
      return json({ ok: true, service: 'fool-online', ws: '/ws?room=CODE' });
    }

    if (url.pathname !== '/ws') {
      return json({ ok: false, error: 'not_found' }, 404);
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return json({ ok: false, error: 'websocket_upgrade_required' }, 426);
    }

    // Автоподбор: очередь живёт в выделенном DO '__queue__'.
    if (url.searchParams.has('queue')) {
      const queueStub = env.ROOMS.get(env.ROOMS.idFromName('__queue__'));
      return queueStub.fetch(request);
    }

    const room = normalizeRoom(url.searchParams.get('room'));
    if (!room) {
      return json({ ok: false, error: 'room_code_required' }, 400);
    }

    const stub = env.ROOMS.get(env.ROOMS.idFromName(room));
    return stub.fetch(request);
  },
};

export { Room };
