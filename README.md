# Krikbuzz Live

Mobile-first live cricket match centre with real-time WebSocket fan-out, reconnect replay, over predictions, moderated fan chat, and grounded AI commentary/Q&A.

Built solo for **India AI Open Round 2** (Full Stack Developer · Build).

## Live Deployment

- **Web App (Vercel):** https://krikbuzz-live-pj-3745.vercel.app/
- **API & WebSocket Hub (Render Docker + Neon PostgreSQL):** https://krikbuzz-live-ugmp.onrender.com
  - Health: `GET /api/health` → `{ "status": "ok" }`
  - Readiness: `GET /api/health/ready` → `{ "status": "ready", "checks": { "database": "ok", "redis": "not_configured" } }`
  - WebSocket: `wss://krikbuzz-live-ugmp.onrender.com/ws?matchId=demo&since=<seq>`
- **Keep-awake:** 10-minute cron ping configured on `/api/health` to stay warm until **31 Jan**.
- **Measured live benchmark:** **50/50** concurrent WSS clients received the same live delivery with **`p50=5ms`**, **`p95=28ms`**, **`max_spread=28ms`** (`< 1000ms`), and Lighthouse **Accessibility `100` / Best Practices `100`** on the live URL.
- **Note on Redis (`G1`):** Production runs single-node in-memory Pub/Sub/rate limiting to avoid exhausting a shared Upstash free-tier quota across projects before 31 Jan; `RedisEventBus` (`enableReadyCheck: false`) and `RedisSlidingWindowRateLimiter` are fully implemented and verified against local Docker Redis (`6382`) and unit/multi-instance tests.

## Architecture at a Glance

```text
React + Vite (apps/web) ──REST / WSS──▶ Express + ws (apps/server)
                                          ├── domain/         (pure TS rules)
                                          ├── application/    (use-cases + ports)
                                          ├── infrastructure/ (Prisma, Redis, LLM, simulator)
                                          └── transport/      (HTTP + WS gateway)
                                                │
                         ┌──────────────────────┼──────────────────────┐
                         ▼                      ▼                      ▼
                    PostgreSQL                Redis               LLM Provider
                 (source of truth)      (optional Pub/Sub)    (mock / gemini / ...)
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full diagram, data model, trade-offs, and 100k-fan analysis, and [PLAN.md](./PLAN.md) for the phased roadmap.

## Tech Stack

- **Monorepo:** npm workspaces (`apps/server`, `apps/web`)
- **Backend:** Node.js, TypeScript (strict), Express, `ws`, Zod _(Phase 1+ adds Prisma + PostgreSQL + Redis Pub/Sub)_
- **Frontend:** React, Vite, TypeScript (strict), `@fontsource/inter` (local, zero external font CDN), dark-only monochrome UI
- **AI:** Pluggable `LlmProvider` port (`mock` offline `$0` default; `gemini` primary live provider; `groq`/`openrouter` supported)
- **Quality & CI:** ESLint (with layer-boundary rules), Prettier, Vitest, GitHub Actions

## Local Setup

### Prerequisites

- Node.js `>= 22` (developed on `v25.8.2`)
- Docker Desktop (for local PostgreSQL & Redis in Phase 1+)

### 1. Install & Configure

```bash
npm install
cp .env.example .env
```

### 2. Start Local Databases (optional in Phase 0)

```bash
docker compose up -d
```

Local ports avoid common conflicts:

- PostgreSQL: `localhost:5435`
- Redis: `localhost:6382`

### 3. Run Development Servers

```bash
npm run dev
```

- API: `http://localhost:4000` (`GET /api/health` → `{ "status": "ok" }`)
- Web: `http://localhost:5173`

### 4. Verification Commands

```bash
npm run format:check
npm run lint
npm run typecheck
npm run build
npm test
```

## `.env.example` Overview

| Variable                | Purpose                                      | Default (local)              |
| ----------------------- | -------------------------------------------- | ---------------------------- |
| `PORT`                  | Express/WS server port                       | `4000`                       |
| `CORS_ORIGIN`           | Allowed frontend origin                      | `http://localhost:5173`      |
| `JWT_SECRET`            | Secret for signing Bearer JWTs (Phase 1+)    | placeholder (change in prod) |
| `DATABASE_URL`          | PostgreSQL connection string                 | `localhost:5435/krikbuzz`    |
| `REDIS_URL`             | Optional Redis Pub/Sub URL (`G1`)            | `localhost:6382`             |
| `DEMO_BALL_INTERVAL_MS` | Always-live `demo` simulator tick            | `2500`                       |
| `LLM_PROVIDER`          | `mock` \| `gemini` \| `groq` \| `openrouter` | `mock`                       |
| `GEMINI_API_KEY`        | API key when `LLM_PROVIDER=gemini`           | empty                        |
| `VITE_API_URL`          | Web client API base URL                      | `http://localhost:4000`      |
| `VITE_WS_URL`           | Web client WS base URL                       | `ws://localhost:4000/ws`     |

Never commit `.env` or real secrets. All tests and CI run offline with `LLM_PROVIDER=mock`.

## Test Logins

_(Seeded in Phase 1 — placeholder values below reflect `.env.example`.)_

| Role  | Email                  | Password                                                                     |
| ----- | ---------------------- | ---------------------------------------------------------------------------- |
| Fan   | `fan@krikbuzz.local`   | Set via `SEED_FAN_PASSWORD` (live demo credentials will be added in Phase 6) |
| Admin | `admin@krikbuzz.local` | Set via `SEED_ADMIN_PASSWORD` (for `POST /api/matches/:id/simulate`)         |

## Feature Status

| Area                                                   | Status   | Notes                                                                                                                    |
| ------------------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| Phase 0 — Foundation, Health API, CI, Layer Boundaries | Complete | Merged via PR #1                                                                                                         |
| M1 — Auth & Roles (`fan` / `admin`)                    | Complete | Merged via PR #2 (`scrypt` + HS256 JWT Bearer auth; server-side RBAC)                                                    |
| M2 — Live Feed & Exact Cricket Scoring                 | Complete | Merged via PR #2 (Prisma schema/migration + seed, pure scoring engine, `/matches`, `/balls?since=`, admin `/simulate`)   |
| M3 — Realtime WS Fan-out (<1s, 50 clients) & Replay    | Complete | Merged via PR #3 (`/ws?matchId=&since=`, zero-gap replay buffer, looping `demo` simulator, monotonic `seq`)              |
| M4 — Over Predictions & Live Leaderboard               | Complete | Merged via PR #4/#5 (pre-over lock, `UNIQUE`, auto-scoring `10`/`3`/`0`, live WS leaderboard)                            |
| M5 — Fan Chat (5/10s limit + AI moderation `422`)      | Complete | Merged via PR #4/#5 (sliding-window limiter `429`, hybrid pre-filter + LLM moderation `422`)                             |
| M6 — Grounded AI Commentary & "Ask the match"          | Complete | Merged via PR #6 (4-layer `MatchFacts` + refusal + numeric check; async commentary; `mock`/`gemini`/`groq`/`openrouter`) |
| M7 — Mobile-First Dark Monochrome UI & A11y            | Complete | Merged via PR #7 (local `Inter`, `#0b0b0c` monochrome, live WS replay, Lighthouse A11y `100` / BP `100` / SEO `100`)     |
| G1 — Redis Pub/Sub across 2 WS Instances               | Complete | Merged via PR #3 (`RedisEventBus` with `enableReadyCheck: false`, in-memory fallback, 2-instance WS test)                |
| G2 — AI Innings Summary (3 Highlights)                 | Complete | Merged via PR #6 (async 3-highlight innings summary persisted & pushed on innings close)                                 |
| Production Deployment (Neon + Render + Vercel)         | Complete | Live at https://krikbuzz-live-pj-3745.vercel.app/ & Render (`50/50` WS `max_spread=28ms`; 10-min cron keep-awake active) |

## Deployment & Live Verification

See [DEPLOY.md](./DEPLOY.md) for step-by-step instructions (Neon PostgreSQL + Upstash Redis + Render Docker + Vercel `apps/web`), plus the **3 walkthrough Q&A notes**.

Once deployed, run the full live contract + 50-client `< 1s` WebSocket benchmark:

```bash
node scripts/verify-live.mjs \
  --api https://<your-api>.onrender.com \
  --ws wss://<your-api>.onrender.com/ws \
  --admin-email <SEED_ADMIN_EMAIL> \
  --admin-password <SEED_ADMIN_PASSWORD>
```

## Submission Summary (3 Lines — Ready to Paste)

> Krikbuzz Live is a mobile-first live cricket match centre built with layered TypeScript (Express, `ws`, Prisma/Postgres, optional Redis Pub/Sub) and a dark monochrome React UI (Lighthouse `100/100/100` A11y/BP/SEO). A looping `demo` simulator streams deliveries every 2.5s with subscribe-buffer-replay-flush reconnects so fans never miss a ball. Includes locked over predictions, live leaderboards, rate-limited AI-moderated chat (`422`), non-blocking commentary, 3-highlight summaries, and grounded Q&A.

## AI Usage Log

_(Required by India AI Open Round 2 rules — updated honestly at the end of every phase.)_

| Date       | Phase               | Tool / Model         | How AI Was Used                                                                                                                                                                                                                                 | What Was Verified / Changed Manually                                                                                                                                                                                                                                                                                      |
| ---------- | ------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-21 | Alignment & Phase 0 | Antigravity (Gemini) | Reviewed problem statement, drafted `PLAN.md`/`ARCHITECTURE.md`/`README.md`, scaffolded monorepo config, ESLint layer-boundary rules, Express health endpoint, React monochrome shell, and GitHub Actions CI                                    | Verified workspace git state & tool versions, confirmed deadline discrepancy (26 Dec rules page vs 27 Dec dashboard), locked Gemini + npm workspaces, ran full local check suite & merged PR #1                                                                                                                           |
| 2026-12-21 | Phase 1 (M1, M2)    | Antigravity (Gemini) | Designed Prisma schema/migration/seed, pure cricket scoring engine, `scrypt` password hasher, JWT token service, Prisma & in-memory repositories, auth/match routes, and unit/contract tests                                                    | Enforced server-side `fan` role on signup, atomic `currentSeq` increment in Prisma transaction, defense-in-depth admin checks, clear explanatory comments; verified checks locally & merged PR #2                                                                                                                         |
| 2026-12-21 | Phase 2 (M3, G1)    | Antigravity (Gemini) | Built `EventBus` port, `InMemoryEventBus`, `RedisEventBus` (`enableReadyCheck: false`), `CompositeReadinessProbe`, `ws` gateway with zero-gap replay buffer, looping `DemoBallSimulator`, and 50-client/replay/G1 tests                         | Preserved monotonic `currentSeq` across demo match loops, capped per-socket replay buffer at 500 events, pre-serialized room broadcasts, forced mid-query race window in replay test; merged PR #3                                                                                                                        |
| 2026-12-22 | Phase 3 (M4, M5)    | Antigravity (Gemini) | Built pure prediction scoring/locking rules, Prisma & in-memory prediction/chat repos, sliding-window rate limiter (memory + Redis), offline `ModerationProvider`, REST routes, auto-scoring hooks, and unit/contract tests                     | Closed ball-0 wide prediction-lock loophole, ordered rate-limiting before moderation to save LLM quota, avoided false positives on cricket slang, added `Retry-After` on `429`; caught Docker port clash (`5433`/`6380` → `5435`/`6382`) & verified live Postgres/Redis smoke pass; merged PR #4/#5                       |
| 2026-12-22 | Phase 4 (M6, G2)    | Antigravity (Gemini) | Built `MatchFacts` deterministic builder, refusal gate, numeric hallucination check, `LlmProvider` port (`mock`, `gemini`, `groq`/`openrouter`), `HybridModerationProvider`, async commentary & G2 3-highlight summary, `/ask` route, and tests | Added 4-layer anti-hallucination guardrail with zero external LLM SDK bloat, verified hallucinated numbers get replaced with DB facts, proved slow LLM never delays ball broadcast; merged PR #6                                                                                                                          |
| 2026-12-23 | Phase 5 (M7)        | Antigravity (Gemini) | Built typed REST + reconnecting WS client (`?since=lastSeq`), dark monochrome CSS design system, `Scoreboard`, `BallFeed`, `PredictionsPanel`, `ChatPanel`, `AskPanel`, `AuthModal`, `AdminBar`, and RTL tests                                  | Caught & fixed duplicate DOM IDs (`useIsDesktop`), `/favicon.ico` 404 (`favicon.svg`), `robots.txt`, stale `<select>` clamping during live ticks, `"1 fan"` pluralization, dialog focus return, sign-out banner clear; verified `0` console errors & Lighthouse `100/100/100` (A11y/BP/SEO) in Chrome; merged PR #7       |
| 2026-12-23 | Phase 6 (Deploy)    | Antigravity (Gemini) | Created multi-stage server `Dockerfile`, `docker-entrypoint.sh` (`prisma migrate deploy`), boot-time `ensureDefaultSeedData`, `render.yaml`, `DEPLOY.md`, `scripts/verify-live.mjs`, trailing-slash CORS trim, and 3-line submission blurb      | Kept secrets out of git, added walkthrough cheat sheet covering all 3 preview questions, verified formatting/lint/typecheck/build/tests; merged PR #8                                                                                                                                                                     |
| 2026-12-27 | Live Deploy & Audit | Antigravity (Gemini) | Diagnosed Gemini `404` (deprecated model), `thought`-part empty response, `429` burst storm, and `redis: "down"` stall; pushed key-ball gating + 60s circuit breaker + grounded Ask fallback (`PR #9`); ran full live API/WS/Chrome E2E audit   | Left `REDIS_URL` unset in prod to preserve shared Upstash quota through 31 Jan; verified `50/50` live WSS (`p50=5ms`, `max_spread=28ms`), exact scoring, replay `1000..1006`, predictions (`10`/`3`/`409`), chat (`201`/`422`/`429`), Ask AI exact DB match, `G2` summary, and Lighthouse `100`/`100` (A11y/BP) on Vercel |
