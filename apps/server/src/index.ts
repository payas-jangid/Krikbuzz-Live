import { createServer } from 'node:http';
import { loadConfig } from './config/env.js';
import { JwtTokenService } from './infrastructure/auth/jwt-token-service.js';
import { ScryptPasswordHasher } from './infrastructure/auth/scrypt-password-hasher.js';
import { InMemoryEventBus } from './infrastructure/events/in-memory-event-bus.js';
import { RedisEventBus } from './infrastructure/events/redis-event-bus.js';
import { CompositeReadinessProbe } from './infrastructure/health/composite-readiness.probe.js';
import { UnconfiguredReadinessProbe } from './infrastructure/health/unconfigured-readiness.probe.js';
import {
  createDemoMatch,
  InMemoryMatchRepository,
  InMemoryUserRepository,
} from './infrastructure/memory/in-memory.repositories.js';
import { createPrismaClient } from './infrastructure/prisma/client.js';
import { PrismaMatchRepository } from './infrastructure/prisma/prisma-match.repository.js';
import { PrismaReadinessProbe } from './infrastructure/prisma/prisma-readiness.probe.js';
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
const users = prisma ? new PrismaUserRepository(prisma) : new InMemoryUserRepository();
const matches = prisma
  ? new PrismaMatchRepository(prisma)
  : new InMemoryMatchRepository([createDemoMatch(config.DEMO_MATCH_ID)]);

// Use Redis Pub/Sub when REDIS_URL is set (multi-instance G1); otherwise stay single-node.
const redisBus = config.REDIS_URL ? new RedisEventBus(config.REDIS_URL) : null;
const eventBus = redisBus ?? new InMemoryEventBus();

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
  generateDelivery: (match) => generateSimulatedDelivery(match),
});

const httpServer = createServer(app);
const wsGateway = attachWsGateway({
  server: httpServer,
  matches,
  eventBus,
});

// Start the always-live looping "demo" simulator (>= 1 ball every 3s).
const simulator = new DemoBallSimulator({
  matchId: config.DEMO_MATCH_ID,
  intervalMs: config.DEMO_BALL_INTERVAL_MS,
  matches,
  eventBus,
  generateDelivery: (match) => generateSimulatedDelivery(match),
});
simulator.start();

httpServer.listen(config.PORT, () => {
  console.log(
    `[krikbuzz-server] listening on http://localhost:${config.PORT} (env=${config.NODE_ENV}, db=${prisma ? 'postgres' : 'memory'}, bus=${redisBus ? 'redis' : 'memory'}, llm=${config.LLM_PROVIDER})`,
  );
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
