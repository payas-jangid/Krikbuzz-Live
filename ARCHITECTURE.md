# Krikbuzz Live — Architecture

This document captures the system design, data model, layer boundaries, key engineering trade-offs, and scaling limits for **Krikbuzz Live**.

## 1. System Overview

```text
                        ┌────────────────────────────────────┐
                        │   React + Vite Mobile-First Web    │
                        │   (Vercel · Inter local font)      │
                        └──────────┬──────────────┬──────────┘
                         HTTPS REST│              │WSS /ws?matchId=...&since=...
                                   ▼              ▼
                        ┌────────────────────────────────────┐
                        │   Express REST + ws Gateway        │
                        │   (Render Docker · trust proxy=1)  │
                        │   transport → application → domain │
                        └────┬────────────┬──────────────┬───┘
                             │            │              │
                Prisma / SQL │    Pub/Sub │              │ Async / On-Demand
                             ▼            ▼              ▼
                   ┌──────────────┐ ┌───────────┐ ┌──────────────────┐
                   │ PostgreSQL   │ │   Redis   │ │  LlmProvider     │
                   │ (Neon prod / │ │ (Upstash /│ │  mock | gemini | │
                   │  5433 local) │ │ 6380 loc) │ │  groq | openrtr  │
                   └──────────────┘ └───────────┘ └──────────────────┘
                                         ▲
                                         │ (G1) 2nd WS instance subscribes
                                         │      to match:<id> channels
```

## 2. Clean Layer Boundaries

Dependencies strictly point inward:

```text
transport/  ──▶  application/  ──▶  domain/
                       ▲
infrastructure/ ───────┘
```

| Layer                 | Responsibility                                                                                                                                                         | Allowed Imports                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `src/domain/`         | Cricket scoring rules, ball sequence invariants, prediction locking/scoring, grounding verification helpers, core types                                                | Only standard TypeScript (no frameworks, DB, Redis, WS, LLM SDKs, or `process.env`) |
| `src/application/`    | Use-cases and port interfaces (`MatchRepository`, `EventBus`, `RateLimiter`, `LlmProvider`, `TokenService`, `PasswordHasher`)                                          | `domain/` only                                                                      |
| `src/infrastructure/` | Concrete adapters: Prisma/PostgreSQL, Redis Pub/Sub (with in-memory fallback), LLM providers (`mock`, `gemini`, `groq`, `openrouter`), ball simulator, JWT/scrypt auth | `domain/`, `application/`, external SDKs                                            |
| `src/transport/`      | Express routes, validation, error mapping (`UpstreamError` → `502`), auth/RBAC middleware, `ws` gateway                                                                | `domain/`, `application/`, `config/` (never Prisma/Redis directly)                  |
| `src/config/`         | Environment parsing & validation                                                                                                                                       | `zod`, `process.env`                                                                |

These boundaries are enforced automatically by **ESLint (`no-restricted-imports`)** and a **Vitest architecture boundary test** that runs in CI.

## 3. Data Model (PostgreSQL + Prisma)

Defined in `apps/server/prisma/schema.prisma` with initial migration at `apps/server/prisma/migrations/20261221000000_init/migration.sql`.

- **`User`** — `id`, `email` (unique), `passwordHash`, `name`, `role` (`FAN` | `ADMIN`), `createdAt`.
- **`Match`** — `id` (includes `"demo"`), `title`, `teamA`, `teamB`, `status` (`LIVE` | `COMPLETED`), `oversPerInnings`, `currentInnings`, `currentSeq`, timestamps.
- **`Innings`** — `id`, `matchId`, `number` (`1` | `2`), `battingTeam`, `bowlingTeam`, `runs`, `wickets`, `legalBalls`, `summary` (nullable, G2), `UNIQUE(matchId, number)`.
- **`Ball`** — `id`, `matchId`, `innings`, `seq` (strictly increasing int), `over` (1-indexed: balls `0.1`–`0.6` are over `1`), `ballInOver`, `batsman`, `bowler`, `runsOffBat`, `extras`, `extraType` (`NONE` | `WIDE` | `NO_BALL` | `BYE` | `LEG_BYE`), `isLegal`, `isWicket`, `wicketType`, `commentary` (nullable, populated async), `createdAt`.
  - **Critical constraint & index:** `UNIQUE(matchId, seq)` — powers atomic sequence allocation and fast `WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC` replay queries.
- **`Prediction`** — `id`, `matchId`, `userId`, `innings`, `over`, `bucket` (`0-5` | `6-10` | `11+`), `pointsAwarded` (nullable until over completes), `createdAt`.
  - **Critical constraint:** `UNIQUE(matchId, userId, innings, over)` — guarantees one prediction per fan per over even under concurrent retries.
- **`ChatMessage`** — `id`, `matchId`, `userId`, `text`, `createdAt`, indexed by `(matchId, createdAt DESC)`.
- **Leaderboard query** — Aggregated from `Prediction.pointsAwarded` grouped by `userId` for each `matchId` (materialized/cached later at scale).

## 4. Key Design Trade-offs (Walkthrough Reference)

### A. Reconnect Replay — Zero Missed Balls

- **Problem:** A naive client reconnect that runs `SELECT * FROM balls WHERE seq > lastSeq` and _then_ subscribes to live WS events creates a race window where a ball emitted between the query and subscribe is silently lost forever.
- **Approach:** **Subscribe → Buffer → Query → Replay → Flush:**
  1. When a socket connects to `/ws?matchId=demo&since=42`, the gateway immediately attaches it to the match room in `REPLAYING` state with an in-memory buffer.
  2. It queries PostgreSQL for all persisted balls with `seq > 42` ordered by `seq ASC`.
  3. It sends each replayed row as `{ "type": "ball", "seq": ... }`, tracking `lastSentSeq`.
  4. It flushes buffered live events where `event.seq > lastSentSeq`, then flips the socket to `LIVE`.
- **Trade-off:** Uses small temporary per-socket memory during reconnect (bounded with a cap; disconnects slow/stale clients to re-sync cleanly) in exchange for strict ordering and zero gaps.

### B. Grounded AI & Non-Blocking Commentary

- **Why not call the LLM inline before broadcasting a ball?** External LLM latency (300 ms–2+ s) or rate limits would violate the `< 1 s` realtime requirement. Instead, the ball is persisted and broadcast immediately, and commentary is generated asynchronously in the background and pushed as a separate commentary-update event.
- **How we stop the AI from inventing stats ("Ask the match"):**
  1. **Structured DB context only:** A pure server query computes verified facts (score, wickets, overs, run rate, top scorers, top bowlers, recent balls, wicket list) strictly from stored `Ball` rows.
  2. **Strict prompt & refusal:** The LLM receives only that JSON facts object and must refuse questions the data cannot answer (weather, player history, future outcomes, missing stats).
  3. **Numeric guardrail check:** Numbers in the generated answer are validated against the allowed numbers derived from the DB facts (plus deterministic fallback templates for unverified/offline responses).
  4. **Offline determinism:** `LLM_PROVIDER=mock` implements the exact same `LlmProvider` port so CI and unit tests run offline at `$0`.
- **Upstream errors:** External LLM HTTP/timeout errors throw a typed `UpstreamError` mapped to HTTP `502`, never an opaque `500`.

### C. Single-Node Simplicity + Redis Pub/Sub Scale-Out (`G1`)

- Local dev and tests work with Redis optional (graceful in-memory `EventBus` fallback).
- When `REDIS_URL` is provided, all WS instances publish/subscribe on `match:<id>` channels with `enableReadyCheck: false` and reconnect-safe readiness checks (required for managed TLS Redis like Upstash).
- PostgreSQL always remains the source of truth for replay; Redis is strictly an ephemeral fan-out transport.

## 5. What Breaks First at 100,000 Fans?

In rough order of failure on a single small container:

1. **Single-node WebSocket fan-out & memory/CPU:** Holding 100k TLS/WS sockets on one Node process exhausts memory, file descriptors, and single-threaded JSON serialization time during a wicket spike.
   - _Fix:_ Horizontally scale stateless WS gateway pods behind a load balancer, shard by `matchId`/room, pre-serialize each ball JSON payload once per broadcast, and fan out via Redis Pub/Sub / NATS / managed WS gateway.
2. **Reconnect thundering herd on PostgreSQL:** After a brief network blip (e.g., stadium tower congestion), 50k clients simultaneously hit `seq > since` against Postgres.
   - _Fix:_ Keep an in-memory/Redis ring buffer of the last ~200 balls per active match (serves 99% of brief reconnects without touching Postgres), add jittered exponential client backoff, and serve older replays from read replicas.
3. **LLM API rate limits & cost:** Per-fan "Ask the match" or per-message moderation under 100k fans will immediately hit provider RPM/token quotas.
   - _Fix:_ Generate ball commentary **once per ball** (not per fan), cache common "Ask" intents for a few seconds per `(matchId, latestSeq)`, use cheap fast models/classifiers for chat moderation, and shed load gracefully with `429`/`503`.
4. **Leaderboard & chat hot-partition writes:** Continuous `GROUP BY` leaderboard queries and hot chat inserts lock/load the primary DB.
   - _Fix:_ Maintain pre-aggregated match scores in Redis Sorted Sets (`ZINCRBY` on over completion) and batch/debounce leaderboard broadcasts; enforce edge + Redis Lua rate limits (`5 msg / 10s`) before requests hit the app server.

## 6. Deployment & Operations Notes

- Express sets `app.set('trust proxy', 1)` so rate limiting reads the real client IP behind Render's proxy.
- `GET /api/health` returns lightweight `{ "status": "ok" }` for uptime checks and contract tests.
- `GET /api/health/ready` reports DB and Redis readiness without crashing when optional Redis is unconfigured.
- Multi-stage Docker builds (`apps/server/Dockerfile`) and `DEPLOY.md` (Neon + Upstash Redis + Render + Vercel) are added in Phase 6.
