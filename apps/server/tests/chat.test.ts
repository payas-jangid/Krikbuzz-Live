import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { ModerationProvider } from '../src/application/ports/chat.port.js';
import type { ChatEvent } from '../src/application/ports/event-bus.port.js';
import { JwtTokenService } from '../src/infrastructure/auth/jwt-token-service.js';
import { ScryptPasswordHasher } from '../src/infrastructure/auth/scrypt-password-hasher.js';
import { DeterministicModerationProvider } from '../src/infrastructure/chat/deterministic-moderation.provider.js';
import { InMemorySlidingWindowRateLimiter } from '../src/infrastructure/chat/sliding-window-rate-limiter.js';
import { InMemoryEventBus } from '../src/infrastructure/events/in-memory-event-bus.js';
import { UnconfiguredReadinessProbe } from '../src/infrastructure/health/unconfigured-readiness.probe.js';
import {
  createDemoMatch,
  InMemoryChatRepository,
  InMemoryMatchRepository,
  InMemoryUserRepository,
} from '../src/infrastructure/memory/in-memory.repositories.js';
import { createApp } from '../src/transport/http/create-app.js';

function setupChatTestApp(customClock?: () => number, customModeration?: ModerationProvider) {
  const users = new InMemoryUserRepository();
  const matches = new InMemoryMatchRepository([createDemoMatch('demo')]);
  const chats = new InMemoryChatRepository(users);
  const eventBus = new InMemoryEventBus();
  const hasher = new ScryptPasswordHasher();
  const tokens = new JwtTokenService('test-secret-key-at-least-16-chars');
  const rateLimiter = new InMemorySlidingWindowRateLimiter(customClock);
  const moderation = customModeration ?? new DeterministicModerationProvider();

  const app = createApp({
    corsOrigin: 'http://localhost:5173',
    readinessProbe: new UnconfiguredReadinessProbe(),
    users,
    hasher,
    tokens,
    matches,
    eventBus,
    chats,
    rateLimiter,
    moderation,
  });

  return { app, eventBus };
}

describe('Fan chat, rate limiting & moderation contract (M5)', () => {
  it('requires auth, allows cricket slang, broadcasts realtime, and blocks abuse with HTTP 422', async () => {
    const { app, eventBus } = setupChatTestApp();
    const published: ChatEvent[] = [];
    eventBus.subscribe('demo', (ev) => {
      if (ev.type === 'chat') published.push(ev);
    });

    // Unauthenticated -> 401
    expect(
      (await request(app).post('/api/matches/demo/chat').send({ text: 'Hello!' })).status,
    ).toBe(401);

    const signup = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Priya',
    });
    const token = signup.body.token as string;

    // Cricket slang must NOT trigger false-positive moderation.
    const okRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'What a killer yorker! Destroy the stumps!' });
    expect(okRes.status).toBe(201);
    expect(okRes.body.message).toMatchObject({
      userName: 'Priya',
      text: 'What a killer yorker! Destroy the stumps!',
    });
    expect(published).toHaveLength(1);

    // Abusive content -> HTTP 422, not persisted, not broadcast.
    const blocked = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'You are an idiot loser' });
    expect(blocked.status).toBe(422);
    expect(published).toHaveLength(1);

    const history = await request(app).get('/api/matches/demo/chat');
    expect(history.status).toBe(200);
    expect(history.body.messages).toHaveLength(1);
  });

  it('enforces 5 messages per 10 seconds before calling moderation, then recovers after window expires', async () => {
    let nowMs = 1_000_000;
    const moderateSpy = vi.fn(async () => ({ allowed: true }));
    const { app } = setupChatTestApp(() => nowMs, { moderate: moderateSpy });

    const signup = await request(app).post('/api/auth/signup').send({
      email: 'spam@example.com',
      password: 'password123',
      name: 'Spammer',
    });
    const token = signup.body.token as string;

    // First 5 messages pass inside 10s.
    for (let i = 1; i <= 5; i += 1) {
      const res = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ text: `Cheer ${i}` });
      expect(res.status).toBe(201);
      nowMs += 500;
    }

    // 6th message inside 10s -> 429 with Retry-After, and moderation is NOT invoked!
    const throttled = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Cheer 6' });
    expect(throttled.status).toBe(429);
    expect(Number(throttled.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(moderateSpy).toHaveBeenCalledTimes(5);

    // Advance past the 10-second sliding window -> allowed again!
    nowMs += 8_000;
    const recovered = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Back after cooldown' });
    expect(recovered.status).toBe(201);
    expect(moderateSpy).toHaveBeenCalledTimes(6);
  });
});
