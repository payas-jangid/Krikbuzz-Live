# Krikbuzz Live — Production Deployment Guide

Target stack: **Neon PostgreSQL + Upstash Redis + Render (Docker) + Vercel (`apps/web`)**.
Designed so the live link works reliably in an incognito window **without manual intervention until Jan 31, 2027**.

---

## 1. Neon PostgreSQL (Free Tier)

1. Create a project in [Neon](https://neon.tech) (choose a region close to your Render service, e.g. Singapore).
2. Copy the **connection string** (`postgresql://...?sslmode=require`).
3. Save it as `DATABASE_URL`.
   - Migrations (`prisma migrate deploy`) and idempotent seeding (`demo` match + `admin`/`fan` users) run **automatically on server boot** via `docker-entrypoint.sh` and `seed-defaults.ts`.

## 2. Upstash Redis (Free Tier — enables `G1` Pub/Sub & distributed rate limiting)

1. Create a Redis database in [Upstash](https://upstash.com) (same region).
2. Copy the **TLS connection string** starting with `rediss://...`.
3. Save it as `REDIS_URL`.
   - Our `RedisEventBus` already sets `enableReadyCheck: false`, `maxRetriesPerRequest: 2`, and automatic `tls: {}` for `rediss://` URLs.
   - _(Optional fallback: if `REDIS_URL` is left unset, the server falls back cleanly to single-node in-memory Pub/Sub and rate limiting.)_

## 3. Render Backend (`apps/server` Docker)

1. Push `main` to GitHub.
2. In [Render](https://render.com), click **New → Blueprint** (uses `render.yaml`) — **or** **New → Web Service → Docker** with:
   - **Docker Context:** `.`
   - **Dockerfile Path:** `apps/server/Dockerfile`
   - **Health Check Path:** `/api/health`
3. Set these environment variables in Render:

| Variable                | Value                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `NODE_ENV`              | `production`                                                                                         |
| `PORT`                  | `4000`                                                                                               |
| `DATABASE_URL`          | Neon `postgresql://...?sslmode=require`                                                              |
| `REDIS_URL`             | Upstash `rediss://...` (optional for single-node)                                                    |
| `CORS_ORIGIN`           | Your Vercel URL (no trailing slash needed; server trims it), e.g. `https://krikbuzz-live.vercel.app` |
| `JWT_SECRET`            | Long random string (`>= 32` chars; `render.yaml` auto-generates)                                     |
| `DEMO_MATCH_ID`         | `demo`                                                                                               |
| `DEMO_BALL_INTERVAL_MS` | `2500` (emits >= 1 ball every 3s, looping forever)                                                   |
| `LLM_PROVIDER`          | `gemini` (or `groq` / `openrouter` / `mock`)                                                         |
| `GEMINI_API_KEY`        | Your Google AI Studio key                                                                            |
| `GEMINI_MODEL`          | `gemini-2.5-flash`                                                                                   |
| `LLM_TIMEOUT_MS`        | `8000`                                                                                               |
| `SEED_ADMIN_EMAIL`      | e.g. `admin@krikbuzz.live`                                                                           |
| `SEED_ADMIN_PASSWORD`   | Strong unique password (document in submission if desired; never commit secrets!)                    |
| `SEED_FAN_EMAIL`        | e.g. `fan@krikbuzz.live`                                                                             |
| `SEED_FAN_PASSWORD`     | Strong unique password                                                                               |

4. Once deployed, confirm:
   - `https://<your-api>.onrender.com/api/health` → `{ "status": "ok" }`
   - `https://<your-api>.onrender.com/api/health/ready` → `{ "status": "ready", "checks": { "database": "ok", "redis": "ok" } }`

> **Keeping Render free tier awake until Jan 31:** Free services spin down after 15 min idle (~40s cold start). Set up a free monitor (e.g. UptimeRobot or cron-job.org) to `GET https://<your-api>.onrender.com/api/health` every **10 minutes** — this endpoint is pure JSON with zero DB/LLM cost.

## 4. Vercel Frontend (`apps/web`)

1. In [Vercel](https://vercel.com), import `payas-jangid/Krikbuzz-Live`.
2. Set **Root Directory** to `apps/web`.
   - Zero build overrides needed: `typescript` is already in `apps/web/package.json` `devDependencies`, and `apps/web/vercel.json` handles SPA rewrites.
3. Add environment variables:
   - `VITE_API_URL` = `https://<your-api>.onrender.com`
   - `VITE_WS_URL` = `wss://<your-api>.onrender.com/ws`
4. Deploy!
5. Copy the final Vercel URL back into Render's `CORS_ORIGIN` (if changed) and trigger a Render redeploy.

## 5. Post-Deploy Verification (Run Before Submitting!)

1. Open the Vercel URL in an **incognito window**: verify scoreboard updates live within 3 seconds, zero console errors.
2. Run the live contract + 50-client `< 1s` realtime verifier:
   ```bash
   node scripts/verify-live.mjs \
     --api https://<your-api>.onrender.com \
     --ws wss://<your-api>.onrender.com/ws \
     --admin-email <SEED_ADMIN_EMAIL> \
     --admin-password <SEED_ADMIN_PASSWORD>
   ```
3. Confirm every line reports `PASS` and fan-out spread across 50 clients is `< 1000ms`.
4. Update `README.md` with your live URL and test fan login, then submit!

---

## Walkthrough Cheat Sheet (3 Preview Questions)

1. **How does a reconnecting fan get missed balls?**
   - `ws-gateway.ts` runs **Subscribe → Buffer → Query → Replay → Flush**: attaches socket in `replaying` mode with a capped `500`-event buffer _before_ querying `SELECT ... WHERE seq > since ORDER BY seq ASC`, sends replayed rows, then flushes buffered live events strictly deduplicated by `seq > lastSentSeq`. Zero missed balls, zero duplicates, strict ascending order — even if a live ball fires mid-DB-query.
2. **How do you stop the AI from inventing stats?**
   - 4 layers in `domain/match-facts.ts` + `application/use-cases/ai.use-cases.ts`: (a) pure TS computes exact `MatchFacts` JSON from stored balls (never LLM math), (b) deterministic scope gate refuses weather/bio/future questions _before_ calling LLM, (c) prompt restricts LLM strictly to `MATCH_FACTS`, (d) post-generation regex check rejects any number not present in `MatchFacts` and substitutes a verified DB template.
3. **What breaks first at 100,000 fans?**
   - Single-node WS sockets/CPU serialization → scale stateless WS pods behind Redis Pub/Sub (`G1`) and pre-serialize payloads once per broadcast (already done). Next: reconnect thundering herd on Postgres → Redis ring buffer of last ~200 balls + jittered backoff + read replicas. Next: LLM rate limits/cost → generate commentary once per ball (already done) + cache Ask intents + shed load gracefully.
