import cors from 'cors';
import express, { type Express } from 'express';
import type {
  PasswordHasher,
  TokenService,
  UserRepository,
} from '../../application/ports/auth.port.js';
import type {
  ChatRepository,
  ModerationProvider,
  RateLimiter,
} from '../../application/ports/chat.port.js';
import type { EventBus } from '../../application/ports/event-bus.port.js';
import type { ReadinessProbe } from '../../application/ports/health.port.js';
import type { LlmProvider } from '../../application/ports/llm.port.js';
import type { MatchRepository } from '../../application/ports/match.port.js';
import type { PredictionRepository } from '../../application/ports/prediction.port.js';
import { getReadiness } from '../../application/use-cases/get-readiness.use-case.js';
import type { BallInput, Match } from '../../domain/entities.js';
import { createAiRouter } from './ai.routes.js';
import { createAuthRouter } from './auth.routes.js';
import { createChatRouter } from './chat.routes.js';
import { errorHandler } from './error-handler.js';
import { createMatchRouter } from './match.routes.js';
import { createPredictionRouter } from './prediction.routes.js';

export interface CreateAppOptions {
  corsOrigin: string;
  readinessProbe: ReadinessProbe;
  users?: UserRepository;
  hasher?: PasswordHasher;
  tokens?: TokenService;
  matches?: MatchRepository;
  eventBus?: EventBus;
  predictions?: PredictionRepository;
  chats?: ChatRepository;
  rateLimiter?: RateLimiter;
  moderation?: ModerationProvider;
  llm?: LlmProvider;
  generateDelivery?: (match: Match) => BallInput;
}

export function createApp(options: CreateAppOptions): Express {
  const { corsOrigin, readinessProbe } = options;
  const app = express();

  // Required behind Render's reverse proxy so IP-based rate limiting reads the real client IP.
  app.set('trust proxy', 1);

  app.use(
    cors({
      // Trim whitespace and trailing slashes so Vercel URLs match cleanly.
      origin: corsOrigin.split(',').map((origin) => origin.trim().replace(/\/+$/, '')),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/health/ready', async (_req, res, next) => {
    try {
      const readiness = await getReadiness(readinessProbe);
      res.status(readiness.status === 'ready' ? 200 : 503).json(readiness);
    } catch (err) {
      next(err);
    }
  });

  if (options.users && options.hasher && options.tokens) {
    app.use(
      '/api/auth',
      createAuthRouter({
        users: options.users,
        hasher: options.hasher,
        tokens: options.tokens,
      }),
    );
  }

  if (options.matches && options.tokens && options.generateDelivery) {
    app.use(
      '/api/matches',
      createMatchRouter({
        matches: options.matches,
        tokens: options.tokens,
        ...(options.eventBus ? { eventBus: options.eventBus } : {}),
        ...(options.predictions ? { predictions: options.predictions } : {}),
        ...(options.llm ? { llm: options.llm } : {}),
        generateDelivery: options.generateDelivery,
      }),
    );
  }

  if (options.matches && options.llm) {
    app.use(
      '/api/matches',
      createAiRouter({
        matches: options.matches,
        llm: options.llm,
        ...(options.eventBus ? { eventBus: options.eventBus } : {}),
      }),
    );
  }

  if (options.matches && options.predictions && options.tokens) {
    app.use(
      '/api/matches',
      createPredictionRouter({
        matches: options.matches,
        predictions: options.predictions,
        tokens: options.tokens,
      }),
    );
  }

  if (
    options.matches &&
    options.chats &&
    options.rateLimiter &&
    options.moderation &&
    options.tokens
  ) {
    app.use(
      '/api/matches',
      createChatRouter({
        matches: options.matches,
        chats: options.chats,
        rateLimiter: options.rateLimiter,
        moderation: options.moderation,
        tokens: options.tokens,
        ...(options.eventBus ? { eventBus: options.eventBus } : {}),
      }),
    );
  }

  app.use(errorHandler);

  return app;
}
