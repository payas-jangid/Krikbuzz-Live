# Krikbuzz Live — Project Plan

> Mobile-first live cricket match centre with grounded AI for **India AI Open Round 2** (Full Stack Developer · Build).
> Target code-freeze & live deploy: **26 Dec, 2026** (dashboard deadline: **Sun 27 Dec, 11:59 PM IST**; live link must remain up until **31 Jan, 2027**).

## Architectural Guardrails

### Non-Negotiable Core Invariants

1. **Monotonic ball `seq`:** Every delivery in a match gets a strictly increasing integer `seq` (`UNIQUE(match_id, seq)` in PostgreSQL), allocated atomically inside the write transaction.
2. **Zero-gap reconnect replay:** On WS connect with `since=<seq>`, the gateway attaches a per-socket live buffer _before_ querying persisted balls (`seq > since` ASC), replays DB rows, then flushes buffered live balls strictly deduplicated by `seq > lastSentSeq`. No missed balls, no duplicates, strict ascending order.
3. **Exact cricket scoring:** Only legal deliveries increment legal ball count and advance overs (`floor(balls/6).(balls%6)`). Wides and no-balls add extra runs without advancing legal balls. Run rate = `runs / (legalBalls / 6)` (safe `0.00` when `0` legal balls).
4. **Prediction integrity:** `UNIQUE(match_id, user_id, innings, over)` in DB. Accepted only before the target over starts. Scored automatically on over completion: `10` exact bucket, `3` adjacent (`0-5 ↔ 6-10`, `6-10 ↔ 11+`), `0` otherwise.
5. **Chat safety & rate limiting:** Per-user limit of `5` messages per `10s` (HTTP `429`). AI moderation runs before broadcast/persistence and blocks abuse with HTTP `422`.
6. **Grounded, non-blocking AI:**
   - Ball commentary runs asynchronously _after_ ball persistence and WS broadcast—never delays the live feed.
   - "Ask the match" builds structured facts strictly from stored DB rows/aggregates; refuses unanswerable questions and never invents numbers.
   - All LLM features sit behind a port with a deterministic offline `mock` adapter so CI and local tests run at `$0`.
7. **Server-side auth & RBAC:** Password hashing, signed JWT Bearer tokens with expiry, server-enforced `fan` and `admin` roles (`POST /api/matches/:id/simulate` is admin-only).

### Clean Layer Boundaries (Enforced by ESLint + Automated Boundary Tests)

- `apps/server/src/domain/` — Pure TypeScript rules, entities, and value objects. Zero imports from Express, Prisma, Redis, `ws`, LLM SDKs, or `process.env`.
- `apps/server/src/application/` — Use-cases and port interfaces. Imports only `domain/`.
- `apps/server/src/infrastructure/` — Adapters for Prisma/PostgreSQL, Redis Pub/Sub (optional with in-memory fallback), LLM providers (`mock` / `gemini` / `groq` / `openrouter`), auth crypto, and ball simulator.
- `apps/server/src/transport/` — Express HTTP routes/middleware (`trust proxy`, typed `UpstreamError` → `502`) and `ws` gateway. Must not import Prisma/Redis directly.

## Target Folder Layout

```text
krikbuzz-live/
├── apps/
│   ├── server/
│   │   ├── prisma/              # schema.prisma, migrations, seed.ts
│   │   ├── src/
│   │   │   ├── config/          # env parsing & validation
│   │   │   ├── domain/          # pure TS cricket, prediction, grounding rules
│   │   │   ├── application/     # use-cases & port interfaces
│   │   │   ├── infrastructure/  # prisma, redis, llm, auth, simulator
│   │   │   ├── transport/       # http routes/middleware, ws gateway
│   │   │   └── index.ts         # composition root
│   │   ├── tests/               # unit, boundary, contract, realtime
│   │   ├── Dockerfile           # multi-stage + docker-entrypoint.sh
│   │   └── package.json
│   └── web/
│       ├── src/
│       │   ├── api/             # REST + reconnecting WS client
│       │   ├── components/      # monochrome hairline UI primitives
│       │   ├── features/        # scoreboard, feed, predictions, leaderboard, chat, ask, admin
│       │   └── styles/          # Inter (@fontsource/inter) + design tokens
│       ├── vercel.json          # SPA rewrites
│       └── package.json         # includes typescript in devDependencies
├── .github/workflows/ci.yml     # format, lint, typecheck, build, test
├── docker-compose.yml           # Postgres (5435) + Redis (6382)
├── .env.example
├── PLAN.md
├── ARCHITECTURE.md
├── README.md
└── DEPLOY.md
```

## Required Contract Checklist

- [x] `GET /api/health` → `{ "status": "ok" }`
- [x] `POST /api/auth/signup` `{email,password,name}` & `POST /api/auth/login` `{email,password}` → `{ "token": "...", "user": {...} }`
- [x] `GET /api/matches`
- [x] `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }`
- [x] WS `/ws?matchId=<id>&since=<seq>` → JSON `{ "type": "ball", "seq": <int>, ... }`
- [x] `POST /api/matches/:id/predictions` `{innings, over, bucket}` (`0-5`, `6-10`, `11+`)
- [x] `GET /api/matches/:id/leaderboard`
- [x] `POST /api/matches/:id/chat` `{text}` (5 msg / 10s, AI moderation HTTP `422`)
- [x] `POST /api/matches/:id/ask` `{question}` → `{ "answer": "..." }`
- [x] `POST /api/matches/:id/simulate` (admin only)

## Phased Roadmap

### Phase 0 — Foundation & Living Docs (Day 1)

- [x] Initialize git repo, configure local `user.name`/`user.email`, add GitHub remote
- [x] Create `.gitignore`, `.gitattributes`, `.env.example`, `docker-compose.yml` (`5435`/`6382`)
- [x] Write living docs: `PLAN.md`, `ARCHITECTURE.md`, `README.md`
- [x] Scaffold npm workspaces (`apps/server`, `apps/web`)
- [x] Implement `GET /api/health` + `GET /api/health/ready` and `trust proxy`
- [x] Configure strict TypeScript, ESLint layer-boundary rules, Prettier, Vitest
- [x] Add server smoke test, automated layer-boundary test, and web smoke test
- [x] Set up `@fontsource/inter` + dark monochrome design tokens + `apps/web/vercel.json`
- [x] Add GitHub Actions CI (`.github/workflows/ci.yml`)
- [x] Verify all checks, commit atomically on `feat/phase-0-foundation`, push & merge PR #1

### Phase 1 — Auth, Data Model & Ball Feed (M1, M2) (Day 1–2)

- [x] Prisma schema, initial SQL migration, idempotent seed script (`demo` match + fan & admin users)
- [x] Pure domain scoring engine (legal balls, extras, overs, run rate, wickets, innings transition)
- [x] Auth signup/login with `scrypt` hashed passwords, HS256 JWT Bearer auth, RBAC middleware
- [x] `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`, `POST /api/matches/:id/simulate` (admin)
- [x] Unit, contract, and layer-boundary tests

### Phase 2 — Realtime WS Hub, Simulator & Replay (M3 + G1) (Day 2)

- [x] Always-live `demo` ball simulator (≥1 ball every 3s, looping forever with monotonic `seq`, configurable tick)
- [x] `ws` hub with subscribe-buffer-query-replay-flush reconnect guarantee
- [x] Redis Pub/Sub event bus adapter (`enableReadyCheck: false`, graceful in-memory fallback) for 2-instance scale-out (`G1`)
- [x] Automated 50-client `< 1s` fan-out test + mid-replay zero-gap dedup test + 2-instance Pub/Sub test

### Phase 3 — Predictions, Leaderboard & Moderated Chat (M4, M5) (Day 3)

- [x] Prediction submission with pre-over lock (incl. opening wide/no-ball) and `UNIQUE(match_id, user_id, innings, over)`
- [x] Automatic scoring on over/innings completion (`10` exact, `3` adjacent) + live WS leaderboard updates
- [x] Per-match realtime chat with sliding-window `5 msg / 10s` rate limiter (in-memory + Redis sorted sets, HTTP `429` + `Retry-After`)
- [x] `ModerationProvider` port with deterministic offline adapter (HTTP `422` for abuse; cricket slang allowed; Phase 4 plugs Gemini)
- [x] Unit, integration, and contract tests

### Phase 4 — Grounded AI Commentary, Ask & Innings Summary (M6 + G2) (Day 3–4)

- [x] Pluggable LLM adapter: `mock` (offline `$0`) + `gemini` (primary) + `groq` / `openrouter` support with typed `UpstreamError` (`502`)
- [x] Async non-blocking ball commentary worker updating clients after ball broadcast
- [x] "Ask the match" deterministic DB-fact grounding + refusal rules + numeric verification
- [x] AI innings summary with 3 highlights on innings completion (`G2`)
- [x] Grounding, refusal, and non-blocking latency tests

### Phase 5 — Mobile-First Dark Monochrome Web UI (M7) (Day 4–5)

- [x] Live scoreboard (`tabular-nums`), ball-by-ball feed, WS connection/replay status indicator
- [x] Predictions widget (locked state, synchronous clamping, result feedback), live leaderboard
- [x] Moderated fan chat (rate limit & `422` feedback), "Ask the match" panel, admin simulate controls
- [x] Loading, empty, and error states; keyboard navigation, `Escape` dismissal, dialog focus restore, ARIA labels
- [x] Chrome verification (`0` console errors/warnings, `0` failed requests) + Lighthouse A11y `100` / Best Practices `100` / SEO `100`

### Phase 6 — Production Deployment & Live Verification (Day 5, Target 26 Dec)

- [x] Multi-stage server `Dockerfile` + `docker-entrypoint.sh` (`prisma migrate deploy` + boot-time idempotent seed)
- [x] `render.yaml` Blueprint + `DEPLOY.md` targeting Neon PostgreSQL + Upstash Redis + Render Docker + Vercel
- [x] Live-URL contract & 50-client `< 1s` verifier script (`scripts/verify-live.mjs`)
- [x] Finalize `README.md` (AI Usage Log, test logins, honest status table, 3-line submission summary)
- [x] Deploy backend (Render + Neon) & frontend (Vercel); add 10-min `/api/health` keep-awake cron; verify incognito access
- [x] Run live end-to-end audit (`M1`–`M7`, `G2`, `50/50` WSS `max_spread=28ms`) and add live URLs to `README.md`

### Optional Bonus (Only After Phases 0–6 Pass Live)

- [ ] Offline PWA scorecard
- [ ] Web Push notifications for wickets
- [ ] Voice "Ask the match"
