# fool-online — сервер онлайна «Дурак от Джокера»

Бесплатный игровой сервер на **Cloudflare Workers + Durable Objects**.
Один Durable Object = одна комната 1 на 1. Клиент (статика на VK-хостинге)
подключается по WebSocket: `wss://fool-online.maguravertigo.workers.dev/ws?room=CODE`.

## Что внутри

| Файл | Назначение |
| --- | --- |
| `src/index.js` | Worker: `/health`, маршрут `/ws?room=CODE` → комната по коду |
| `src/room.js` | Durable Object «комната» + очередь автоподбора. Фаза 2: авторитетный движок переводного режима 1 на 1 (колода, монетка первого хода, проверка каждого хода, добор), серверный бот для практики |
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

## Протокол фазы 2

Подключение: `/ws?queue=1&name=...` (автоподбор) или `/ws?room=CODE&token=...`.
Очередь (DO `__queue__`): `waiting` → через 8 c без пары создаётся комната
против серверного бота; при паре — комната против человека. Сервер шлёт обоим
`matched {room, token, you, opponent}`, клиенты переподключаются в комнату.

Клиент → сервер: `{type:'move', action}` где action —
`{type:'attack', card, dump?}`, `{type:'defense', card, pairIdx}`,
`{type:'translate', card}`, `{type:'take'|'pass'|'done'}`, либо `{type:'ping', ts}`.
Карта — код вида `10hearts` (ранг+масть).

Сервер → клиент: `welcome {role, opponent, deal{deckCards, trumpCard, yourHand,
firstAttacker}, state}`, `move {actor, action, state}` (принятый ход +
персональный снапшот: своя рука, число карт соперника, стол, фаза, чей ход),
`error {error, action}` (ход отклонён), `peer_joined`/`peer_left`,
`game_over {winnerRole, state}`, `pong`.

Роли: первый игрок — `0`, второй — `1`, без валидного токена — `spectator`.
Колода (36) тасуется сервером; `deckCards` — исходный порядок Deck клиента
(pop с конца), клиент строит по нему зеркальную колоду для анимаций, а сервер
держит авторитетное состояние и проверяет каждый ход.

Тест движка без второго человека: `test/connect-test.mjs` — скриптовые
игроки играют полные партии (человек–человек и человек–бот).
