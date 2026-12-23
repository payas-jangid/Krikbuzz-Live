/**
 * Post-deploy live verifier for Krikbuzz Live.
 * Exercises the exact India AI Open Round 2 contract AND the 50-client < 1s
 * WebSocket fan-out benchmark against any running local or production URL.
 *
 * Usage:
 *   node scripts/verify-live.mjs \
 *     --api https://krikbuzz-live-api.onrender.com \
 *     --ws wss://krikbuzz-live-api.onrender.com/ws \
 *     [--admin-email admin@krikbuzz.live --admin-password ...]
 */
import WebSocket from 'ws';

function getArg(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const apiBase = getArg('api', 'http://localhost:4000').replace(/\/+$/, '');
const wsBase = getArg('ws', `${apiBase.replace(/^http/i, 'ws')}/ws`).replace(/\/+$/, '');
const adminEmail = getArg('admin-email');
const adminPassword = getArg('admin-password');
const clientCount = Number(getArg('clients', '50'));

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`FAIL: ${msg}`);
  }
}

async function jsonReq(path, options = {}) {
  const res = await fetch(`${apiBase}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON response
  }
  return { status: res.status, json, headers: res.headers };
}

function openWsClient(url, targetSeq) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const received = [];
    let resolved = false;
    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        ws.close();
        reject(new Error(`WS timeout waiting for seq >= ${targetSeq}`));
      }
    }, 10_000);

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') {
        received.push({ seq: msg.seq, at: Date.now() });
        if (!resolved && msg.seq >= targetSeq) {
          resolved = true;
          clearTimeout(timer);
          resolve({ ws, received, hitAt: Date.now(), hitSeq: msg.seq });
        }
      }
    });

    ws.on('error', (err) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}

async function main() {
  console.log(`Verifying API=${apiBase}  WS=${wsBase}  clients=${clientCount}`);

  // 1. Health & readiness
  const health = await jsonReq('/api/health');
  assert(health.status === 200 && health.json?.status === 'ok', 'GET /api/health contract failed');
  console.log('PASS  GET /api/health -> { status: "ok" }');

  const ready = await jsonReq('/api/health/ready');
  console.log('INFO  GET /api/health/ready ->', ready.status, JSON.stringify(ready.json));

  // 2. Auth signup + login
  const email = `verify-${Date.now()}@krikbuzz.test`;
  const password = 'verify-password-123';
  const signup = await jsonReq('/api/auth/signup', {
    method: 'POST',
    body: { email, password, name: 'Live Verifier' },
  });
  assert(signup.status === 201 && signup.json?.token, 'POST /api/auth/signup failed');

  const login = await jsonReq('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert(login.status === 200 && login.json?.token, 'POST /api/auth/login failed');
  const fanToken = login.json.token;
  console.log('PASS  Auth signup & login');

  // 3. Matches & RBAC simulate
  const matches = await jsonReq('/api/matches');
  const demo = matches.json?.matches?.find((m) => m.id === 'demo');
  assert(matches.status === 200 && demo, 'GET /api/matches missing demo match');

  const fanSim = await jsonReq('/api/matches/demo/simulate', {
    method: 'POST',
    token: fanToken,
    body: {},
  });
  assert(fanSim.status === 403, `Expected 403 for fan simulate, got ${fanSim.status}`);
  console.log('PASS  GET /api/matches & fan simulate blocked (403)');

  // 4. Ask the match (grounded + refusal)
  const askStats = await jsonReq('/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'Who is the top scorer?' },
  });
  assert(askStats.status === 200 && typeof askStats.json?.answer === 'string', 'Ask stats failed');

  const askRefusal = await jsonReq('/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'What is the weather?' },
  });
  assert(
    askRefusal.status === 200 &&
      /can only answer|can't answer/i.test(askRefusal.json?.answer ?? ''),
    `Expected refusal, got ${JSON.stringify(askRefusal.json)}`,
  );
  console.log('PASS  POST /api/matches/demo/ask (grounded + refusal)');

  // 5. Chat moderation (422) + rate limit (429)
  const okChat = await jsonReq('/api/matches/demo/chat', {
    method: 'POST',
    token: fanToken,
    body: { text: 'Live verifier cheer!' },
  });
  assert(okChat.status === 201, `Expected 201 for clean chat, got ${okChat.status}`);

  const badChat = await jsonReq('/api/matches/demo/chat', {
    method: 'POST',
    token: fanToken,
    body: { text: 'You are an idiot' },
  });
  assert(badChat.status === 422, `Expected 422 for abusive chat, got ${badChat.status}`);

  // Send 4 more messages quickly (5 total allowed) then confirm the 6th hits 429.
  for (let i = 0; i < 4; i += 1) {
    await jsonReq('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: `Rate check ${i}` },
    });
  }
  const rlChat = await jsonReq('/api/matches/demo/chat', {
    method: 'POST',
    token: fanToken,
    body: { text: 'Should rate limit' },
  });
  assert(rlChat.status === 429, `Expected 429 on 6th chat in 10s, got ${rlChat.status}`);
  console.log('PASS  Chat moderation (422) & rate limit (429)');

  // 6. Leaderboard & ball replay REST
  const lb = await jsonReq('/api/matches/demo/leaderboard');
  assert(lb.status === 200 && Array.isArray(lb.json?.leaderboard), 'Leaderboard failed');
  const sinceStart = Math.max(0, demo.currentSeq - 3);
  const balls = await jsonReq(`/api/matches/demo/balls?since=${sinceStart}`);
  assert(balls.status === 200 && Array.isArray(balls.json?.balls), 'Balls replay failed');
  console.log(`PASS  Leaderboard & /balls?since=${sinceStart} (${balls.json.balls.length} balls)`);

  // 7. 50-client WS fan-out benchmark (< 1s spread across all connected clients)
  const freshMatch = (await jsonReq('/api/matches')).json.matches.find((m) => m.id === 'demo');
  const targetSeq = freshMatch.currentSeq + 1;

  const clientPromises = Array.from({ length: clientCount }, () =>
    openWsClient(`${wsBase}?matchId=demo&since=${freshMatch.currentSeq}`, targetSeq),
  );

  // If admin creds were supplied, trigger the delivery immediately after opening sockets.
  if (adminEmail && adminPassword) {
    const adminLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword },
    });
    assert(adminLogin.status === 200, 'Admin login failed');
    await new Promise((r) => setTimeout(r, 400));
    const simRes = await jsonReq('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminLogin.json.token,
      body: { runsOffBat: 4, extras: 0, extraType: 'NONE', isWicket: false },
    });
    assert(simRes.status === 201, 'Admin simulate failed');
  }

  const results = await Promise.all(clientPromises);
  for (const r of results) r.ws.close();

  const times = results.map((r) => r.hitAt);
  const spreadMs = Math.max(...times) - Math.min(...times);
  assert(spreadMs < 1000, `50-client fan-out spread ${spreadMs}ms exceeded 1000ms`);
  console.log(
    `PASS  WS ${clientCount}-client fan-out for seq #${targetSeq}: spread=${spreadMs}ms (< 1000ms)`,
  );
  console.log('\nALL LIVE CHECKS PASSED.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
