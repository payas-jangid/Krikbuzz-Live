import { createServer } from 'node:http';
import {
  generateAndBroadcastCommentary,
  generateAndBroadcastInningsSummary,
} from './application/use-cases/ai.use-cases.js';
import { settleCompletedOver } from './application/use-cases/prediction.use-cases.js';
import { loadConfig } from './config/env.js';
import { JwtTokenService } from './infrastructure/auth/jwt-token-service.js';
import { ScryptPasswordHasher } from './infrastructure/auth/scrypt-password-hasher.js';
import {
  InMemorySlidingWindowRateLimiter,
  RedisSlidingWindowRateLimiter,
} from './infrastructure/chat/sliding-window-rate-limiter.js';
import { InMemoryEventBus } from './infrastructure/events/in-memory-event-bus.js';
import { RedisEventBus } from './infrastructure/events/redis-event-bus.js';
import { CompositeReadinessProbe } from './infrastructure/health/composite-readiness.probe.js';
import { UnconfiguredReadinessProbe } from './infrastructure/health/unconfigured-readiness.probe.js';
import { createLlmProvider, HybridModerationProvider } from './infrastructure/llm/llm-factory.js';
import {
  createDemoMatch,
  InMemoryChatRepository,
  InMemoryMatchRepository,
  InMemoryPredictionRepository,
  InMemoryUserRepository,
} from './infrastructure/memory/in-memory.repositories.js';
import { createPrismaClient } from './infrastructure/prisma/client.js';
import { PrismaChatRepository } from './infrastructure/prisma/prisma-chat.repository.js';
import { PrismaMatchRepository } from './infrastructure/prisma/prisma-match.repository.js';
import { PrismaPredictionRepository } from './infrastructure/prisma/prisma-prediction.repository.js';
import { PrismaReadinessProbe } from './infrastructure/prisma/prisma-readiness.probe.js';
import { ensureDefaultSeedData } from './infrastructure/prisma/seed-defaults.js';
import { PrismaUserRepository } from './infrastructure/prisma/prisma-user.repository.js';
import { DemoBallSimulator } from './infrastructure/simulator/demo-ball-simulator.js';
import { generateSimulatedDelivery } from './infrastructure/simulator/sample-deliveries.js';
import { createApp } from './transport/http/create-app.js';
import { attachWsGateway } from './transport/ws/ws-gateway.js';

const config = loadConfig();
const hasher = new ScryptPasswordHasher();
const tokens = new JwtTokenService(config.JWT_SECRET);

// Use PostgreSQL via Prisma when DATABASE_URL is set; otherwise fall back cleanly
// to in-memory stores so local experiments work even without Docker running.
const prisma = config.DATABASE_URL ? createPrismaClient(config.DATABASE_URL) : null;
const memoryUsers = prisma ? null : new InMemoryUserRepository();
const memoryMatches = prisma
  ? null
  : new InMemoryMatchRepository([createDemoMatch(config.DEMO_MATCH_ID)]);
const memoryPredictions = prisma
  ? null
  : new InMemoryPredictionRepository(memoryMatches!, memoryUsers!);

const users = prisma ? new PrismaUserRepository(prisma) : memoryUsers!;
const matches = prisma ? new PrismaMatchRepository(prisma) : memoryMatches!;
const predictions = prisma ? new PrismaPredictionRepository(prisma) : memoryPredictions!;
const chats = prisma ? new PrismaChatRepository(prisma) : new InMemoryChatRepository(memoryUsers!);

// Use Redis Pub/Sub + Redis rate limiting when REDIS_URL is set (multi-instance G1).
const redisBus = config.REDIS_URL ? new RedisEventBus(config.REDIS_URL) : null;
const eventBus = redisBus ?? new InMemoryEventBus();
const rateLimiter = redisBus
  ? new RedisSlidingWindowRateLimiter(redisBus.getPublisherClient())
  : new InMemorySlidingWindowRateLimiter();

// Pluggable AI adapter: mock ($0 offline) | gemini | groq | openrouter.
const { provider: llm, activeName: activeLlm } = createLlmProvider(config);
const moderation = new HybridModerationProvider(llm);
const aiDeps = { matches, llm, eventBus };

const baseProbe = prisma ? new PrismaReadinessProbe(prisma) : new UnconfiguredReadinessProbe();
const readinessProbe = new CompositeReadinessProbe(
  baseProbe,
  redisBus ? () => redisBus.ping() : undefined,
);

const app = createApp({
  corsOrigin: config.CORS_ORIGIN,
  readinessProbe,
  users,
  hasher,
  tokens,
  matches,
  eventBus,
  predictions,
  chats,
  rateLimiter,
  moderation,
  llm,
  generateDelivery: (match) => generateSimulatedDelivery(match),
});

const httpServer = createServer(app);
const wsGateway = attachWsGateway({
  server: httpServer,
  matches,
  eventBus,
});

// Configure the always-live looping "demo" simulator (>= 1 ball every 3s).
const simulator = new DemoBallSimulator({
  matchId: config.DEMO_MATCH_ID,
  intervalMs: config.DEMO_BALL_INTERVAL_MS,
  matches,
  eventBus,
  generateDelivery: (match) => generateSimulatedDelivery(match),
  onBallPersisted: ({ ball, inningsComplete }) => {
    void generateAndBroadcastCommentary(aiDeps, ball);
    if (inningsComplete) {
      void generateAndBroadcastInningsSummary(aiDeps, ball.matchId, ball.innings);
    }
  },
  onOverComplete: async ({ matchId, innings, over }) => {
    await settleCompletedOver(predictions, eventBus, { matchId, innings, over });
  },
  onMatchReset: (matchId) => {
    memoryPredictions?.clearForMatch(matchId);
  },
});

async function bootstrap() {
  if (prisma) {
    await ensureDefaultSeedData(prisma, hasher, config);
  }

  // Start the always-live looping "demo" simulator (>= 1 ball every 3s).
  simulator.start();

  httpServer.listen(config.PORT, () => {
    console.log(
      `[krikbuzz-server] listening on http://localhost:${config.PORT} (env=${config.NODE_ENV}, db=${prisma ? 'postgres' : 'memory'}, bus=${redisBus ? 'redis' : 'memory'}, llm=${activeLlm})`,
    );
  });
}

bootstrap().catch((err) => {
  console.error('[krikbuzz-server] failed to start:', err);
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    simulator.stop();
    httpServer.close(async () => {
      await wsGateway.close();
      await eventBus.close();
      await prisma?.$disconnect();
      process.exit(0);
    });
  });
}
