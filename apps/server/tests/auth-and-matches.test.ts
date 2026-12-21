import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { JwtTokenService } from '../src/infrastructure/auth/jwt-token-service.js';
import { ScryptPasswordHasher } from '../src/infrastructure/auth/scrypt-password-hasher.js';
import { UnconfiguredReadinessProbe } from '../src/infrastructure/health/unconfigured-readiness.probe.js';
import {
  createDemoMatch,
  InMemoryMatchRepository,
  InMemoryUserRepository,
} from '../src/infrastructure/memory/in-memory.repositories.js';
import { generateSimulatedDelivery } from '../src/infrastructure/simulator/sample-deliveries.js';
import { createApp } from '../src/transport/http/create-app.js';

async function buildTestContext(oversPerInnings = 20) {
  const users = new InMemoryUserRepository();
  const matches = new InMemoryMatchRepository([createDemoMatch('demo', oversPerInnings)]);
  const hasher = new ScryptPasswordHasher();
  const tokens = new JwtTokenService('test-secret-key-at-least-16-chars');

  const adminPasswordHash = await hasher.hash('admin-pass-123');
  const admin = await users.create({
    email: 'admin@test.local',
    passwordHash: adminPasswordHash,
    name: 'Admin User',
    role: 'admin',
  });
  const adminToken = tokens.sign({
    id: admin.id,
    email: admin.email,
    name: admin.name,
    role: admin.role,
  });

  const app = createApp({
    corsOrigin: 'http://localhost:5173',
    readinessProbe: new UnconfiguredReadinessProbe(),
    users,
    hasher,
    tokens,
    matches,
    generateDelivery: (match) => generateSimulatedDelivery(match, 0),
  });

  return { app, adminToken };
}

describe('Auth contract (M1)', () => {
  it('signs up a fan, hides passwordHash, ignores injected admin role, and blocks duplicates', async () => {
    const { app } = await buildTestContext();

    const signup = await request(app).post('/api/auth/signup').send({
      email: 'Fan1@Example.com',
      password: 'password123',
      name: 'Rohit Fan',
      role: 'admin', // Must be ignored server-side
    });

    expect(signup.status).toBe(201);
    expect(typeof signup.body.token).toBe('string');
    expect(signup.body.user).toMatchObject({
      email: 'fan1@example.com',
      name: 'Rohit Fan',
      role: 'fan',
    });
    expect(signup.body.user.passwordHash).toBeUndefined();

    const duplicate = await request(app).post('/api/auth/signup').send({
      email: 'fan1@example.com',
      password: 'password123',
      name: 'Duplicate',
    });
    expect(duplicate.status).toBe(409);
  });

  it('logs in with valid credentials and rejects wrong password or unknown email identically', async () => {
    const { app } = await buildTestContext();

    await request(app).post('/api/auth/signup').send({
      email: 'alice@example.com',
      password: 'secret-password',
      name: 'Alice',
    });

    const ok = await request(app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'secret-password',
    });
    expect(ok.status).toBe(200);
    expect(typeof ok.body.token).toBe('string');
    expect(ok.body.user.email).toBe('alice@example.com');

    const badPass = await request(app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'wrong',
    });
    const unknown = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'wrong',
    });

    expect(badPass.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(badPass.body.message).toBe(unknown.body.message);
  });
});

describe('Matches, RBAC simulate & ball replay contract (M1, M2)', () => {
  it('lists the demo match and enforces admin-only simulate', async () => {
    const { app, adminToken } = await buildTestContext();

    const listRes = await request(app).get('/api/matches');
    expect(listRes.status).toBe(200);
    expect(listRes.body.matches).toHaveLength(1);
    expect(listRes.body.matches[0]).toMatchObject({
      id: 'demo',
      status: 'live',
      currentInnings: 1,
      currentOver: 1,
      currentSeq: 0,
    });

    // Unauthenticated -> 401
    const unauth = await request(app).post('/api/matches/demo/simulate').send({});
    expect(unauth.status).toBe(401);

    // Fan -> 403
    const fanSignup = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Fan',
    });
    const forbidden = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanSignup.body.token}`)
      .send({});
    expect(forbidden.status).toBe(403);

    // Admin -> 201
    const sim = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runsOffBat: 4, extraType: 'NONE', extras: 0, isWicket: false });
    expect(sim.status).toBe(201);
    expect(sim.body.ball.seq).toBe(1);
    expect(sim.body.ball.totalRuns).toBe(4);
    expect(sim.body.match.innings[0]).toMatchObject({
      runs: 4,
      legalBalls: 1,
      overs: '0.1',
      runRate: 24,
    });
  });

  it('returns strictly monotonic balls after since=<seq> and handles extras accurately', async () => {
    const { app, adminToken } = await buildTestContext();

    // 1: dot ball (legal)
    await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runsOffBat: 0, extras: 0, extraType: 'NONE', isWicket: false });
    // 2: wide (illegal -> +1 run, overs stays 0.1)
    await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runsOffBat: 0, extras: 1, extraType: 'WIDE', isWicket: false });
    // 3: six (legal -> +6 runs, overs becomes 0.2)
    const third = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runsOffBat: 6, extras: 0, extraType: 'NONE', isWicket: false });

    expect(third.body.ball.seq).toBe(3);
    expect(third.body.match.innings[0]).toMatchObject({
      runs: 7,
      legalBalls: 2,
      overs: '0.2',
      runRate: 21,
    });

    const replayAll = await request(app).get('/api/matches/demo/balls?since=0');
    expect(replayAll.status).toBe(200);
    expect(replayAll.body.balls.map((b: { seq: number }) => b.seq)).toEqual([1, 2, 3]);

    const replayTail = await request(app).get('/api/matches/demo/balls?since=1');
    expect(replayTail.status).toBe(200);
    expect(replayTail.body.balls.map((b: { seq: number }) => b.seq)).toEqual([2, 3]);

    const invalidSince = await request(app).get('/api/matches/demo/balls?since=-1');
    expect(invalidSince.status).toBe(400);

    const missingMatch = await request(app).get('/api/matches/unknown/balls?since=0');
    expect(missingMatch.status).toBe(404);
  });

  it('transitions from innings 1 to innings 2 when oversPerInnings completes', async () => {
    const { app, adminToken } = await buildTestContext(1); // 1-over match

    let lastRes;
    for (let i = 0; i < 6; i += 1) {
      lastRes = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runsOffBat: 1, extras: 0, extraType: 'NONE', isWicket: false });
    }

    expect(lastRes?.body.inningsComplete).toBe(true);
    expect(lastRes?.body.match.currentInnings).toBe(2);
    expect(lastRes?.body.match.currentOver).toBe(1);
    expect(lastRes?.body.match.innings[0].runs).toBe(6);
    expect(lastRes?.body.match.innings[0].overs).toBe('1.0');
  });
});
