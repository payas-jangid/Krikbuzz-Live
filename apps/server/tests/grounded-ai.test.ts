import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CommentaryEvent,
  InningsSummaryEvent,
  RealtimeEvent,
} from '../src/application/ports/event-bus.port.js';
import type { LlmProvider } from '../src/application/ports/llm.port.js';
import {
  askTheMatch,
  generateAndBroadcastCommentary,
  resetCommentaryCooldown,
} from '../src/application/use-cases/ai.use-cases.js';
import { UpstreamError } from '../src/domain/errors.js';
import {
  areNumbersGroundedInFacts,
  buildMatchFacts,
  REFUSAL_MESSAGE,
} from '../src/domain/match-facts.js';
import { JwtTokenService } from '../src/infrastructure/auth/jwt-token-service.js';
import { ScryptPasswordHasher } from '../src/infrastructure/auth/scrypt-password-hasher.js';
import { InMemoryEventBus } from '../src/infrastructure/events/in-memory-event-bus.js';
import { UnconfiguredReadinessProbe } from '../src/infrastructure/health/unconfigured-readiness.probe.js';
import { GeminiLlmProvider } from '../src/infrastructure/llm/gemini-llm.provider.js';
import { HybridModerationProvider } from '../src/infrastructure/llm/llm-factory.js';
import { MockLlmProvider } from '../src/infrastructure/llm/mock-llm.provider.js';
import {
  createDemoMatch,
  InMemoryMatchRepository,
  InMemoryUserRepository,
} from '../src/infrastructure/memory/in-memory.repositories.js';
import { generateSimulatedDelivery } from '../src/infrastructure/simulator/sample-deliveries.js';
import { createApp } from '../src/transport/http/create-app.js';

async function setupAiTestApp(llm: LlmProvider = new MockLlmProvider(), oversPerInnings = 20) {
  const users = new InMemoryUserRepository();
  const matches = new InMemoryMatchRepository([createDemoMatch('demo', oversPerInnings)]);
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
    llm,
    generateDelivery: (m) => generateSimulatedDelivery(m, 0),
  });

  return { app, matches, eventBus, adminToken };
}

describe('Grounded AI facts & anti-hallucination guardrails (M6)', () => {
  afterEach(() => {
    resetCommentaryCooldown();
    vi.restoreAllMocks();
  });

  it('computes exact batter, bowler, boundary, and over facts from stored balls', async () => {
    const matches = new InMemoryMatchRepository([createDemoMatch('demo')]);
    await matches.appendBall('demo', {
      batsman: 'V. Kohli',
      bowler: 'P. Cummins',
      runsOffBat: 4,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
    });
    await matches.appendBall('demo', {
      batsman: 'V. Kohli',
      bowler: 'P. Cummins',
      runsOffBat: 0,
      extras: 1,
      extraType: 'WIDE',
      isWicket: false,
    });
    await matches.appendBall('demo', {
      batsman: 'V. Kohli',
      bowler: 'P. Cummins',
      runsOffBat: 6,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
    });
    await matches.appendBall('demo', {
      batsman: 'R. Sharma',
      bowler: 'P. Cummins',
      runsOffBat: 0,
      extras: 0,
      extraType: 'NONE',
      isWicket: true,
      wicketType: 'bowled',
    });

    const match = (await matches.findMatchById('demo'))!;
    const balls = await matches.listBallsSince('demo', 0);
    const facts = buildMatchFacts(match, balls);

    expect(facts.topBatters[0]).toMatchObject({
      name: 'V. Kohli',
      runs: 10,
      balls: 2, // Wide does NOT count as ball faced
      fours: 1,
      sixes: 1,
    });
    expect(facts.topBowlers[0]).toMatchObject({
      name: 'P. Cummins',
      wickets: 1,
      runsConceded: 11,
      legalBalls: 3,
      overs: '0.3',
    });
    expect(facts.totalFours).toBe(1);
    expect(facts.totalSixes).toBe(1);
    expect(facts.totalExtras).toBe(1);
    expect(areNumbersGroundedInFacts('Kohli has 10 runs off 2 balls.', facts)).toBe(true);
    expect(areNumbersGroundedInFacts('Kohli smashed 99 runs today!', facts)).toBe(false);
  });

  it('refuses unanswerable questions without calling the LLM', async () => {
    const answerSpy = vi.fn(async () => 'should never run');
    const spyLlm: LlmProvider = {
      generateCommentary: async () => '',
      answerMatchQuestion: answerSpy,
      summarizeInnings: async () => '',
      moderateMessage: async () => ({ allowed: true }),
    };
    const { matches } = await setupAiTestApp(spyLlm);

    const weather = await askTheMatch({ matches, llm: spyLlm }, 'demo', 'What is the weather?');
    const bio = await askTheMatch({ matches, llm: spyLlm }, 'demo', 'How old is Virat Kohli?');
    const future = await askTheMatch({ matches, llm: spyLlm }, 'demo', 'Who will win the match?');

    expect(weather.answer).toBe(REFUSAL_MESSAGE);
    expect(bio.answer).toBe(REFUSAL_MESSAGE);
    expect(future.answer).toBe(REFUSAL_MESSAGE);
    expect(answerSpy).not.toHaveBeenCalled();
  });

  it('replaces hallucinated numbers from a misbehaving LLM with verified DB facts', async () => {
    const hallucinatingLlm: LlmProvider = {
      generateCommentary: async () => 'Great shot!',
      answerMatchQuestion: async () => 'V. Kohli is top scorer with 187 runs off 42 balls!',
      summarizeInnings: async () => '1. Kohli scored 187.\n2. Boom.\n3. Win.',
      moderateMessage: async () => ({ allowed: true }),
    };
    const { app, matches } = await setupAiTestApp(hallucinatingLlm);

    await matches.appendBall('demo', {
      batsman: 'V. Kohli',
      bowler: 'M. Starc',
      runsOffBat: 6,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
    });

    const res = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is the top scorer?' });

    expect(res.status).toBe(200);
    // Must NEVER contain the invented "187" or "42"!
    expect(res.body.answer).not.toContain('187');
    expect(res.body.answer).not.toContain('42');
    expect(res.body.answer).toContain('V. Kohli');
    expect(res.body.answer).toContain('6 runs');
  });

  it('never blocks the live ball feed while generating AI commentary asynchronously', async () => {
    const slowLlm: LlmProvider = {
      async generateCommentary() {
        await new Promise((r) => setTimeout(r, 250));
        return 'Async commentary line!';
      },
      answerMatchQuestion: async () => REFUSAL_MESSAGE,
      summarizeInnings: async () => '',
      moderateMessage: async () => ({ allowed: true }),
    };
    const { app, eventBus, adminToken, matches } = await setupAiTestApp(slowLlm);

    const events: RealtimeEvent[] = [];
    let resolveCommentary!: (ev: CommentaryEvent) => void;
    const commentaryArrived = new Promise<CommentaryEvent>((r) => {
      resolveCommentary = r;
    });
    eventBus.subscribe('demo', (ev) => {
      events.push(ev);
      if (ev.type === 'commentary') resolveCommentary(ev);
    });

    const start = Date.now();
    const res = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runsOffBat: 4, extras: 0, extraType: 'NONE', isWicket: false });
    const ballLatencyMs = Date.now() - start;

    expect(res.status).toBe(201);
    expect(ballLatencyMs).toBeLessThan(150);
    expect(events[0]?.type).toBe('ball');

    const comm = await commentaryArrived;
    expect(comm).toMatchObject({
      type: 'commentary',
      matchId: 'demo',
      seq: 1,
      commentary: 'Async commentary line!',
    });

    const stored = await matches.listBallsSince('demo', 0);
    expect(stored[0]?.commentary).toBe('Async commentary line!');
  });

  it('generates and stores a grounded 3-highlight summary when an innings finishes (G2)', async () => {
    const { app, eventBus, adminToken, matches } = await setupAiTestApp(new MockLlmProvider(), 1);

    let resolveSummary!: (ev: InningsSummaryEvent) => void;
    const summaryArrived = new Promise<InningsSummaryEvent>((r) => {
      resolveSummary = r;
    });
    eventBus.subscribe('demo', (ev) => {
      if (ev.type === 'innings_summary') resolveSummary(ev);
    });

    for (let i = 0; i < 6; i += 1) {
      await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          batsman: 'S. Gill',
          bowler: 'P. Cummins',
          runsOffBat: 2,
          extras: 0,
          extraType: 'NONE',
          isWicket: false,
        });
    }

    const summaryEvent = await summaryArrived;
    expect(summaryEvent.innings).toBe(1);
    expect(summaryEvent.summary).toContain('1.');
    expect(summaryEvent.summary).toContain('2.');
    expect(summaryEvent.summary).toContain('3.');
    expect(summaryEvent.summary).toContain('12');

    const match = await matches.findMatchById('demo');
    expect(match?.innings[0]?.summary).toBe(summaryEvent.summary);
  });

  it('maps Gemini HTTP failures to typed UpstreamError (502) and falls back cleanly in hybrid moderation', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('rate limited', { status: 429 }));

    const gemini = new GeminiLlmProvider({
      apiKey: 'fake-key',
      model: 'gemini-2.5-flash',
      timeoutMs: 2000,
    });

    await expect(
      gemini.answerMatchQuestion('score?', buildMatchFacts(createDemoMatch(), [])),
    ).rejects.toBeInstanceOf(UpstreamError);

    const hybrid = new HybridModerationProvider(gemini);
    // Obvious abuse still blocked instantly by pre-filter.
    expect((await hybrid.moderate('you are an idiot')).allowed).toBe(false);
    // Normal message survives transient upstream 429 cleanly.
    expect((await hybrid.moderate('Great bowling!')).allowed).toBe(true);
  });

  it('skips live LLM for routine balls, trips 60s cooldown on 429, and falls back gracefully on ask', async () => {
    const commentSpy = vi.fn(async () => {
      throw new UpstreamError('Gemini API returned HTTP 429.');
    });
    const failingLlm: LlmProvider = {
      generateCommentary: commentSpy,
      answerMatchQuestion: async () => {
        throw new UpstreamError('Gemini API returned HTTP 429.');
      },
      summarizeInnings: async () => '',
      moderateMessage: async () => ({ allowed: true }),
    };
    const { matches } = await setupAiTestApp(failingLlm);

    // Routine single -> deterministic template (0 LLM calls).
    const dot = await matches.appendBall('demo', {
      batsman: 'R. Sharma',
      bowler: 'P. Cummins',
      runsOffBat: 1,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
    });
    await generateAndBroadcastCommentary({ matches, llm: failingLlm }, dot.ball);
    expect(commentSpy).toHaveBeenCalledTimes(0);

    // First boundary -> calls LLM, catches 429, trips 60s cooldown.
    const four = await matches.appendBall('demo', {
      batsman: 'R. Sharma',
      bowler: 'P. Cummins',
      runsOffBat: 4,
      extras: 0,
      extraType: 'NONE',
      isWicket: false,
    });
    await generateAndBroadcastCommentary({ matches, llm: failingLlm }, four.ball);
    expect(commentSpy).toHaveBeenCalledTimes(1);

    // Next wicket during cooldown -> skips LLM completely (still 1 call total).
    const wkt = await matches.appendBall('demo', {
      batsman: 'R. Sharma',
      bowler: 'P. Cummins',
      runsOffBat: 0,
      extras: 0,
      extraType: 'NONE',
      isWicket: true,
      wicketType: 'bowled',
    });
    await generateAndBroadcastCommentary({ matches, llm: failingLlm }, wkt.ball);
    expect(commentSpy).toHaveBeenCalledTimes(1);

    // Ask falls back cleanly to verified DB facts instead of failing with 502.
    const ask = await askTheMatch({ matches, llm: failingLlm }, 'demo', 'Who is the top scorer?');
    expect(ask.answer).toContain('R. Sharma');
    expect(ask.answer).toContain('5 runs');
  });

  it('ignores Gemini thought parts when extracting response text', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: 'internal reasoning...', thought: true },
                  { text: 'Four runs through cover!' },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const gemini = new GeminiLlmProvider({
      apiKey: 'fake-key',
      model: 'gemini-test-model',
      timeoutMs: 2000,
    });
    const text = await gemini.answerMatchQuestion('score?', buildMatchFacts(createDemoMatch(), []));
    expect(text).toBe('Four runs through cover!');
  });
});
