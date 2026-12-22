import { Router } from 'express';
import { z } from 'zod';
import type { TokenService } from '../../application/ports/auth.port.js';
import type {
  ChatRepository,
  ModerationProvider,
  RateLimiter,
} from '../../application/ports/chat.port.js';
import type { EventBus } from '../../application/ports/event-bus.port.js';
import type { MatchRepository } from '../../application/ports/match.port.js';
import {
  listRecentChatMessages,
  postChatMessage,
} from '../../application/use-cases/chat.use-cases.js';
import { ValidationError } from '../../domain/errors.js';
import { requireAuth, type AuthenticatedRequest } from './auth.middleware.js';

const ChatBodySchema = z.object({
  text: z.string(),
});

export interface ChatRouterDeps {
  matches: MatchRepository;
  chats: ChatRepository;
  rateLimiter: RateLimiter;
  moderation: ModerationProvider;
  tokens: TokenService;
  eventBus?: EventBus;
}

export function createChatRouter(deps: ChatRouterDeps): Router {
  const router = Router();

  router.get('/:id/chat', async (req, res, next) => {
    try {
      const rawLimit = req.query.limit;
      const limit = rawLimit === undefined ? 50 : Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1) {
        throw new ValidationError('Query parameter "limit" must be a positive integer.');
      }

      const messages = await listRecentChatMessages(
        { matches: deps.matches, chats: deps.chats },
        String(req.params.id),
        limit,
      );
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/chat',
    requireAuth(deps.tokens),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = ChatBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid chat payload.');
        }

        const message = await postChatMessage(
          {
            matches: deps.matches,
            chats: deps.chats,
            rateLimiter: deps.rateLimiter,
            moderation: deps.moderation,
            ...(deps.eventBus ? { eventBus: deps.eventBus } : {}),
          },
          {
            matchId: String(req.params.id),
            userId: req.user!.userId,
            text: parsed.data.text,
          },
        );
        res.status(201).json({ message });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
