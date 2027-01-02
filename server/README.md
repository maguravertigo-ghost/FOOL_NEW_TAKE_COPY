# fool-online — сервер онлайна «Дурак от Джокера»

Бесплатный игровой сервер на **Cloudflare Workers + Durable Objects**.
Один Durable Object = одна комната 1 на 1. Клиент (статика на VK-хостинге)
подключается по WebSocket: `wss://fool-online.maguravertigo.workers.dev/ws?room=CODE`.

## Что внутри

| Файл | Назначение |
| --- | --- |
| `src/index.js` | Worker: `/health`, маршрут `/ws?room=CODE` → комната по коду |
| `src/room.js` | Durable Object «комната». Фаза 1: только соединение (роли 0/1, события `welcome`/`peer_joined`/`peer_left`/`ping`/`relay`) |
| `wrangler.toml` | Имя воркера, биндинг `ROOMS`, SQLite-миграция (бесплатный план) |
| `test/connect-test.mjs` | Проверка: два клиента в одной комнате, ping/pong, relay, уход пира |

Фаза 2 (следующая): авторитетная игровая логика в комнате — сервер держит
колоду и обе руки, клиентам отправляет только их карты, проверяет каждый ход,
таймеры через `setAlarm()`.

## Деплой (основной путь — GitHub Actions)

Workflow `.github/workflows/deploy-fool-server.yml` деплоит сервер
при push изменений в `server/**` или вручную из вкладки Actions.

Нужны два секрета в репозитории (Settings → Secrets and variables → Actions),
значения — только туда, **не в чат и не в коммит**:

- `CLOUDFLARE_ACCOUNT_ID` — ID аккаунта из URL дашборда
  (`dash.cloudflare.com/<ACCOUNT_ID>/...`)
- `CLOUDFLARE_API_TOKEN` — Cloudflare: аватар → My Profile → API Tokens →
  Create Token → шаблон **Edit Cloudflare Workers**

## Локальная разработка (нужен современный Node ≥ 20)

```bash
cd server
npm install
npm run dev     # wrangler dev --local, адрес ws://127.0.0.1:8787/ws
npm test        # проверка соединения (второй терминал)
```

На Windows 7 с Node 12 локально не запустить (Wrangler требует современный
Node) — для этого и нужен GitHub Actions либо любой современный компьютер.

## Протокол фазы 1

Клиент → сервер: `{type:'ping', ts}`, любые прочие JSON (в фазе 1 релеятся второму).
Сервер → клиент: `welcome {room, role, peers}`, `peer_joined`, `peer_left`,
`pong`, `relay {from, payload}`, `error {error}`.
Роли: первый игрок — `0`, второй — `1`, дальнейшие подключения — `spectator`.
