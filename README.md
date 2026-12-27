# Krikbuzz Live

A real-time cricket match centre: live ball-by-ball feed, over predictions with a leaderboard, moderated fan chat, and "Ask the match" answers computed from the match's own data. A demo match (`id: "demo"`) is always live and loops forever.

**Live: https://krikkbuz-live-cricket-application.onrender.com**

![Desktop view: scoreboard, ball-by-ball feed and the predictions panel](docs/screenshots/desktop.jpg)

| Match | Predict | Ask the match |
| --- | --- | --- |
| <img src="docs/screenshots/mobile-match.jpg" width="240" alt="Phone view of the live scoreboard and feed"> | <img src="docs/screenshots/mobile-predict.jpg" width="240" alt="Phone view of the over prediction panel"> | <img src="docs/screenshots/mobile-ask.jpg" width="240" alt="Phone view of questions answered from match data"> |

## Run it

Needs Node 22.18 or newer. No database install is needed: without `DATABASE_URL` the app runs an embedded Postgres in `./data`.

```
npm install
cp .env.example .env
npm run build
npm start
```

Open http://localhost:4000. The very first start takes a few extra seconds to create the database.

| Command | What it does |
| --- | --- |
| `npm run dev` and `npm run dev:web` | API on 4000 with restart on change, and UI on 5173 with hot reload |
| `npm test` | All unit, contract and realtime tests |
| `npm run typecheck` | Type check |

To run a contract suite against a real, **empty** Postgres database: `TEST_DATABASE_URL=postgres://... npx vitest run tests/api.test.ts` (use a fresh database for `tests/realtime.test.ts`).

### Test logins (local)

Created at startup from `.env`. These are the `.env.example` values; set your own for anything public.

| Role | Email | Password |
| --- | --- | --- |
| Fan | `fan@krikbuzz.test` | `fan-local-only-1` |
| Admin | `admin@krikbuzz.test` | `admin-local-only-1` |

The live site uses different logins, which are not published here. Anyone can create a fan account there.

### Turn on the LLM

Set `LLM_PROVIDER` (`gemini`, `groq` or `openrouter`) and `LLM_API_KEY` in `.env`. Without a key, commentary, moderation, summaries and Q&A use built-in rules. Providers retire models often; if calls fail with 404, set `LLM_MODEL` to a current one.

### Deploy

- **Any Docker host with WebSockets**: `Dockerfile` serves the UI, API and `/ws` on one port. Needs `DATABASE_URL` and a `JWT_SECRET` of 32+ characters.
- **Render**: `render.yaml` creates the service and database.
- **Two instances locally**: `docker compose up --build`, then http://localhost:8080.

- **UI on Vercel, server elsewhere**: `vercel.json` builds only the UI. Deploy the server first (Render, for example), then set `VITE_API_URL` in Vercel to its address, such as `https://your-app.onrender.com`, and redeploy.

Vercel cannot run the server part: this app needs a process that stays up to hold WebSockets open and bowl the demo match.

## API

Errors are `{ "error": "...", "code": "..." }`. Send `Authorization: Bearer <token>` where a login is needed.

| Method and path | Access | Notes |
| --- | --- | --- |
| `GET /api/health` | Public | `{ "status": "ok" }` |
| `POST /api/auth/signup`, `/login` | Public | `{ token, user }`. Signup returns 201 and is always a `fan` |
| `GET /api/matches` | Public | Array of matches |
| `GET /api/matches/:id` | Public | Match and its innings summaries |
| `GET /api/matches/:id/balls?since=` | Public | `{ balls }`, strictly after `since` |
| `GET /api/matches/:id/scorecard` | Public | Computed scorecard of the current game |
| `POST /api/matches/:id/predictions` | Login | 201; 409 `locked` or `already_predicted`; 400 for an over that does not exist |
| `GET /api/matches/:id/predictions/me` | Login | Your last 30 picks |
| `GET /api/matches/:id/leaderboard` | Public | Ranked array |
| `GET`, `POST /api/matches/:id/chat` | Post needs login | 429 after 5 messages in 10 s, 422 if abusive |
| `POST /api/matches/:id/ask` | Public | `{ answer }`, 20 a minute per IP |
| `POST /api/matches/:id/simulate` | Admin | `{ action: "start" \| "stop" \| "ball", balls? }`, default `start`. `demo` cannot be stopped |
| `WS /ws?matchId=&since=` | Public | `hello`, then missed balls in order, then live. Without `since`: live only |

Choices where the brief left room:

- **`over` and `ball` are 1-based.** `runs` on a ball is the total for that delivery (`batterRuns + extras`).
- **`innings` never repeats within a match id.** The demo's second game is innings 3 and 4, so "one prediction per fan per over" stays exact while it loops.
- **Any over that has not started can be predicted** through the API; the UI offers the next one.
- **An over cut short** (all out or target reached) is scored on the runs made. Overs never bowled are void.

## Feature status

| Item | Status |
| --- | --- |
| M1 Auth and roles | Done |
| M2 Live feed and data model | Done |
| M3 Realtime and ordered replay | Done, tested with 100 clients |
| M4 Predictions and leaderboard | Done |
| M5 Chat, rate limit, moderation | Done |
| M6 Commentary and Ask the match | Done; tested with stubbed models, not yet with a live LLM key |
| M7 UI states and accessibility | Done |
| G1 Two instances over Redis | Done; tested with a Redis mock, not a real Redis server |
| G2 Innings summary | Done |
| Bonus: offline scorecard | Done (last score and app shell) |
| Bonus: voice questions | Done where the browser supports speech recognition |
| Bonus: push notifications | Not built |
| Docker image | Running on Render |
| `docker-compose.yml` and `render.yaml` | Written, not run |

## AI usage log

| Where | How AI was used |
| --- | --- |
| Building this project | Code, tests and docs were written by Claude (Claude Code) from the project brief |
| Ball commentary | LLM writes one line from one ball's data; checked before use |
| Ask the match | LLM classifies the question only; the server computes the answer |
| Innings summary | LLM rewords three computed facts; checked before use |
| Chat moderation | Rules first, then an LLM verdict |

See [ARCHITECTURE.md](ARCHITECTURE.md) for how it works.
