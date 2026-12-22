import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { LeaderboardEvent } from '../src/application/ports/event-bus.port.js';
import { bucketForRuns, checkPredictionOpen, scorePrediction } from '../src/domain/predictions.js';
import { JwtTokenService } from '../src/infrastructure/auth/jwt-token-service.js';
import { ScryptPasswordHasher } from '../src/infrastructure/auth/scrypt-password-hasher.js';
import { InMemoryEventBus } from '../src/infrastructure/events/in-memory-event-bus.js';
import { UnconfiguredReadinessProbe } from '../src/infrastructure/health/unconfigured-readiness.probe.js';
import {
  createDemoMatch,
  InMemoryMatchRepository,
  InMemoryPredictionRepository,
  InMemoryUserRepository,
} from '../src/infrastructure/memory/in-memory.repositories.js';
import { generateSimulatedDelivery } from '../src/infrastructure/simulator/sample-deliveries.js';
import { createApp } from '../src/transport/http/create-app.js';

async function setupPredictionTestApp() {
  const users = new InMemoryUserRepository();
  const matches = new InMemoryMatchRepository([createDemoMatch('demo')]);
  const predictions = new InMemoryPredictionRepository(matches, users);
  const eventBus = new InMemoryEventBus();
  const hasher = new ScryptPasswordHasher();
  const tokens = new JwtTokenService('test-secret-key-at-least-16-chars');

  const adminHash = await hasher.hash('admin-pass-123');
  const admin = await users.create({
    email: 'admin@test.local',
    passwordHash: adminHash,
    name: 'Admin',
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
    eventBus,
    predictions,
    generateDelivery: (m) => generateSimulatedDelivery(m, 0),
  });

  return { app, adminToken, eventBus };
}

describe('Prediction domain rules (M4)', () => {
  it('maps over run totals into exact buckets', () => {
    expect(bucketForRuns(0)).toBe('0-5');
    expect(bucketForRuns(5)).toBe('0-5');
    expect(bucketForRuns(6)).toBe('6-10');
    expect(bucketForRuns(10)).toBe('6-10');
    expect(bucketForRuns(11)).toBe('11+');
    expect(bucketForRuns(24)).toBe('11+');
  });

  it('scores 10 for exact, 3 for adjacent, and 0 for opposite bucket', () => {
    expect(scorePrediction('0-5', 4)).toBe(10);
    expect(scorePrediction('6-10', 8)).toBe(10);
    expect(scorePrediction('11+', 15)).toBe(10);

    expect(scorePrediction('0-5', 7)).toBe(3);
    expect(scorePrediction('6-10', 2)).toBe(3);
    expect(scorePrediction('6-10', 12)).toBe(3);
    expect(scorePrediction('11+', 9)).toBe(3);

    expect(scorePrediction('0-5', 14)).toBe(0);
    expect(scorePrediction('11+', 3)).toBe(0);
  });

  it('locks overs that have started and leaves upcoming overs open', () => {
    const match = createDemoMatch('demo', 20);
    expect(checkPredictionOpen(match, 1, 1, false)).toEqual({ open: true });
    // Opening wide before first legal ball locks over 1.
    expect(checkPredictionOpen(match, 1, 1, true).open).toBe(false);

    // 1 legal ball bowled -> over 1 locked, over 2 still open.
    match.innings[0]!.legalBalls = 1;
    expect(checkPredictionOpen(match, 1, 1).open).toBe(false);
    expect(checkPredictionOpen(match, 1, 2)).toEqual({ open: true });

    // Exactly 6 legal balls (1.0) -> over 1 locked, over 2 still open until bowled.
    match.innings[0]!.legalBalls = 6;
    expect(checkPredictionOpen(match, 1, 1).open).toBe(false);
    expect(checkPredictionOpen(match, 1, 2)).toEqual({ open: true });

    // Completed match rejects all predictions.
    match.status = 'completed';
    expect(checkPredictionOpen(match, 2, 1).open).toBe(false);
  });
});

describe('Predictions & leaderboard HTTP contract (M4)', () => {
  it('enforces auth, prevents duplicate predictions, locks started overs, and auto-scores leaderboard', async () => {
    const { app, adminToken, eventBus } = await setupPredictionTestApp();
    const leaderboardEvents: LeaderboardEvent[] = [];
    eventBus.subscribe('demo', (ev) => {
      if (ev.type === 'leaderboard') leaderboardEvents.push(ev);
    });

    // Unauthenticated -> 401
    const unauth = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(unauth.status).toBe(401);

    // Three fans sign up
    const fanA = await request(app).post('/api/auth/signup').send({
      email: 'a@example.com',
      password: 'password123',
      name: 'Asha',
    });
    const fanB = await request(app).post('/api/auth/signup').send({
      email: 'b@example.com',
      password: 'password123',
      name: 'Bala',
    });
    const fanC = await request(app).post('/api/auth/signup').send({
      email: 'c@example.com',
      password: 'password123',
      name: 'Chirag',
    });

    // Before over 1 starts: Asha predicts 6-10 (will be EXACT), Bala 0-5 (ADJACENT), Chirag 11+ (ADJACENT)
    expect(
      (
        await request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fanA.body.token}`)
          .send({ innings: 1, over: 1, bucket: '6-10' })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fanB.body.token}`)
          .send({ innings: 1, over: 1, bucket: '0-5' })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fanC.body.token}`)
          .send({ innings: 1, over: 1, bucket: '11+' })
      ).status,
    ).toBe(201);

    // Duplicate prediction for same fan + same over -> 409
    const dup = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanA.body.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(dup.status).toBe(409);

    // Opening wide locks over 1 immediately even though legalBalls is still 0.
    await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runsOffBat: 0, extras: 1, extraType: 'WIDE', isWicket: false });

    const lateFan = await request(app).post('/api/auth/signup').send({
      email: 'late@example.com',
      password: 'password123',
      name: 'Late',
    });
    const lockedOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${lateFan.body.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(lockedOver.status).toBe(409);

    // Over 2 is still open!
    const over2 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${lateFan.body.token}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(over2.status).toBe(201);

    // Complete over 1: 1 wide + 6 singles = 7 total runs -> bucket "6-10"
    for (let i = 0; i < 6; i += 1) {
      await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runsOffBat: 1, extras: 0, extraType: 'NONE', isWicket: false });
    }

    // Leaderboard updated automatically + WS event emitted!
    expect(leaderboardEvents).toHaveLength(1);
    const lb = await request(app).get('/api/matches/demo/leaderboard');
    expect(lb.status).toBe(200);
    expect(lb.body.leaderboard[0]).toMatchObject({
      name: 'Asha',
      points: 10,
      exactHits: 1,
      rank: 1,
    });
    expect(lb.body.leaderboard[1]).toMatchObject({ name: 'Bala', points: 3, rank: 2 });
    expect(lb.body.leaderboard[2]).toMatchObject({ name: 'Chirag', points: 3, rank: 3 });

    const mine = await request(app)
      .get('/api/matches/demo/predictions/me')
      .set('Authorization', `Bearer ${fanA.body.token}`);
    expect(mine.status).toBe(200);
    expect(mine.body.predictions[0]).toMatchObject({ over: 1, bucket: '6-10', pointsAwarded: 10 });
  });
});
