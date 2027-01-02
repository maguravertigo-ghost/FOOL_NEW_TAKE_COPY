// Проверка слоя соединения: два клиента в одной комнате.
// Локально: npm run dev (в другом терминале) && npm test
// Или с боевым адресом: WS_URL=wss://fool-online.maguravertigo.workers.dev/ws npm test
import WebSocket from 'ws';

const BASE = process.env.WS_URL || 'ws://127.0.0.1:8787/ws';
const ROOM = 'TEST42';

let failures = 0;
const check = (label, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) failures++;
};

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE}?room=${ROOM}`);
    const inbox = [];
    const waiters = [];
    ws.on('message', (raw) => {
      let data = null;
      try { data = JSON.parse(raw.toString()); } catch { /* ignore */ }
      if (!data) return;
      inbox.push(data);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].type === data.type) {
          waiters[i].resolve(data);
          waiters.splice(i, 1);
        }
      }
    });
    ws.on('error', reject);
    ws.on('open', () => resolve({
      name,
      ws,
      inbox,
      waitFor: (type, timeoutMs = 5000) => {
        const found = inbox.find((m) => m.type === type);
        if (found) return Promise.resolve(found);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error(`${name}: timeout waiting ${type}`)), timeoutMs);
          waiters.push({ type, resolve: (v) => { clearTimeout(timer); res(v); } });
        });
      },
      send: (obj) => ws.send(JSON.stringify(obj)),
      close: () => ws.close(),
    }));
  });
}

try {
  const a = await connect('A');
  const welcomeA = await a.waitFor('welcome');
  check('A gets role 0', welcomeA.role === 0 && welcomeA.room === ROOM);

  const b = await connect('B');
  const welcomeB = await b.waitFor('welcome');
  check('B gets role 1', welcomeB.role === 1);

  const joined = await a.waitFor('peer_joined');
  check('A sees peer_joined', joined.role === 1 && joined.peers === 2);

  a.send({ type: 'ping', ts: 12345 });
  const pong = await a.waitFor('pong');
  check('ping -> pong', pong.ts === 12345);

  a.send({ type: 'move-test', value: 7 });
  const relay = await b.waitFor('relay');
  check('A -> B relay', relay.from === 0 && relay.payload?.value === 7);

  const leftPromise = a.waitFor('peer_left');
  b.close();
  const left = await leftPromise;
  check('B close -> peer_left', left.role === 1);

  a.close();
} catch (error) {
  console.error('ERROR', error.message);
  failures++;
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
