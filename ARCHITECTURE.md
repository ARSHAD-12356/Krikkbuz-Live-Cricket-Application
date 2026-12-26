# Architecture

One Node process serves the UI, the REST API, the WebSocket hub and the match simulator. State lives in Postgres, so more instances can be added with Redis between them.

```mermaid
flowchart LR
  Fan[Browser] -- REST --> API[Express API]
  Fan <-- /ws --> Hub[WebSocket hub]
  API --> DB[(Postgres)]
  Sim[Simulator] -- "1. store ball, settle over" --> DB
  Sim -- "2. publish" --> Bus{Event bus}
  API -- chat --> Bus
  Bus --> Hub
  Bus <-. optional .-> Redis[(Redis Pub/Sub)]
  Redis <-.-> Other[Other instances]
  Hub -- replay missed balls --> DB
  Sim -- "3. queue, never awaited" --> Writer[AI writer]
  Writer --> LLM[LLM provider]
  Writer -- commentary, summaries --> DB
  Writer --> Bus
```

| Folder | Contents |
| --- | --- |
| `shared/` | Types and the scorecard maths, used by the server, the UI and the tests |
| `server/src/sim/` | `engine.ts` (pure rules of the game) and `service.ts` (timing, storage) |
| `server/src/ai/` | LLM client, commentary, summary, moderation, Ask the match |
| `server/src/hub.ts` | WebSocket fan-out and replay |
| `web/src/` | React UI |

## Data model

```mermaid
erDiagram
  matches ||--o{ balls : has
  matches ||--o{ predictions : has
  matches ||--o{ chat_messages : has
  matches ||--o{ innings_summaries : has
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  users { uuid id PK
    text email UK
    text password_hash
    text role "fan or admin" }
  matches { text id PK
    int last_seq
    int game_start_seq
    jsonb sim_state
    timestamptz last_ball_at }
  balls { text match_id PK
    int seq PK
    int innings
    int over
    int runs
    bool is_legal
    text commentary }
  predictions { uuid id PK
    int innings
    int over
    text bucket
    int points }
  innings_summaries { text match_id PK
    int innings PK
    jsonb highlights }
```

- `balls` has primary key `(match_id, seq)`. `seq` is `last_seq + 1`, assigned while the match row is locked, so it has no gaps or repeats.
- `predictions` is unique on `(match_id, innings, over, user_id)`: the database enforces one pick per over.
- The scorecard is never stored as separate totals. `shared/scorecard.ts` computes it from the balls, so the UI, API and AI answers cannot disagree.

## How a reconnecting fan gets missed balls in order

1. The browser remembers the last `seq` it applied and reconnects with `since=<seq>`.
2. The hub adds the socket to the match room **first**, marked as catching up, so no ball can fall between the database read and the live feed.
3. It reads balls after `since` from Postgres in `seq` order and sends them. Live balls arriving meanwhile are not sent directly; they raise the "newest" marker and the loop keeps reading until it reaches it.
4. Then the socket goes live. From here a ball is sent only if it is exactly `lastSeq + 1`. A lower one is a duplicate and dropped. A higher one means something was missed (a lost Redis message, for example), so the hub goes back to step 3.

The browser also ignores any `seq` it already has.

## Predictions lock

The ball insert takes `FOR UPDATE` on the match row and a prediction takes `FOR SHARE`. A prediction is therefore either stored before the over's first ball or sees that ball and gets 409. Scoring runs in the same transaction as the over's last ball.

## How the AI is kept from inventing stats

- **Ask the match**: the model never writes the answer. It picks one intent from a fixed list plus an optional player, innings and over. The server checks those and computes the answer from the stored balls. An unknown question gets a refusal. The worst a bad model reply can do is answer a different question, with correct numbers.
- **Commentary**: the prompt holds one ball. The line is rejected if it has a number that is not from that ball, a number word that does not match, a milestone, an unknown name, or a wrong wicket claim. A rule-based line replaces it.
- **Innings summary**: the server writes three factual sentences. The model may reword them, and a rewording that changes any number or player is discarded.

These text checks are strict on numbers and names, but cannot catch every invented adjective.

**Latency**: a ball is stored and broadcast before its commentary is queued. If the model falls behind, older balls get rule-based lines. A 429 pauses calls for 30 seconds.

**Moderation**: rules catch slurs, threats and directed insults, including disguised spelling. The LLM judges the rest with a 1.5 s limit. If it fails, the message is allowed: chat stays up at the cost of missing subtler abuse.

## More than one instance

Every instance runs the simulator loop. The row lock and the `last_ball_at` check mean only one bowls each ball, and if it dies another carries on without an election. Balls go to local sockets directly and to other instances through Redis. Chat rate limits use Redis too, falling back to per-instance limits if it is down.

## What breaks first at 100,000 concurrent fans

A ball is about 750 bytes every 2.5 seconds, so 100,000 fans means 40,000 sends a second and roughly 30 MB/s before chat. These are estimates; the largest measured test here is 100 clients.

| Order | What breaks | Fix | Trade-off |
| --- | --- | --- | --- |
| 1 | **Fan-out in one Node process.** One event loop writes every socket, so late fans miss the 1 s target, and memory and file descriptors run short | Separate stateless socket servers from the API, about 10,000 fans each, behind a load balancer and fed by Redis | More servers to run, and a deploy must drain sockets slowly |
| 2 | **Reconnect storm.** A socket server restart sends thousands of replays to Postgres at once | Keep the current game's balls in memory on each socket server and replay from there; the browser already adds random delay | A little memory, and old replays still need Postgres |
| 3 | **Chat.** Each message goes to everyone, so 50 messages a second becomes 5 million sends | Split fans into rooms, batch messages every 250 ms, sample when busy | Fans no longer see every message |
| 4 | **Prediction rush.** Tens of thousands of inserts in the seconds before an over, all share-locking the row the next ball must lock | Accept picks into a Redis stream with a server-side cut-off time and insert in batches; keep the unique constraint | A pick is confirmed slightly before it is durable |
| 5 | **Leaderboard.** It sums all predictions after every over | Keep totals in a Redis sorted set, rebuilt from Postgres if lost | Two copies to keep in step |

Further out, `balls` grows by about 35,000 rows a day from the demo and `since=0` returns all of them, because the contract asks for every ball. The UI asks only for the current game. A long-running deployment should archive old games and page that endpoint.
