import { Router } from 'express';
import { z } from 'zod';
import type { TokenService } from '../../application/ports/auth.port.js';
import type { EventBus } from '../../application/ports/event-bus.port.js';
import type { LlmProvider } from '../../application/ports/llm.port.js';
import type { MatchRepository } from '../../application/ports/match.port.js';
import type { PredictionRepository } from '../../application/ports/prediction.port.js';
import {
  generateAndBroadcastCommentary,
  generateAndBroadcastInningsSummary,
} from '../../application/use-cases/ai.use-cases.js';
import {
  getBallsSince,
  listMatches,
  simulateBall,
} from '../../application/use-cases/match.use-cases.js';
import { settleCompletedOver } from '../../application/use-cases/prediction.use-cases.js';
import type { BallInput, Match } from '../../domain/entities.js';
import { NotFoundError, ValidationError } from '../../domain/errors.js';
import { requireAuth, requireRole, type AuthenticatedRequest } from './auth.middleware.js';

const SimulateBodySchema = z
  .object({
    batsman: z.string().min(1).optional(),
    bowler: z.string().min(1).optional(),
    runsOffBat: z.number().int().min(0).max(6).optional(),
    extras: z.number().int().min(0).max(6).optional(),
    extraType: z.enum(['NONE', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE']).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.string().nullable().optional(),
  })
  .optional();

export interface MatchRouterDeps {
  matches: MatchRepository;
  tokens: TokenService;
  eventBus?: EventBus;
  predictions?: PredictionRepository;
  llm?: LlmProvider;
  generateDelivery: (match: Match) => BallInput;
}

export function createMatchRouter({
  matches,
  tokens,
  eventBus,
  predictions,
  llm,
  generateDelivery,
}: MatchRouterDeps): Router {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      const items = await listMatches(matches);
      res.json({ matches: items });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/balls', async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const rawSince = req.query.since;
      const since = rawSince === undefined ? 0 : Number(rawSince);

      if (!Number.isInteger(since) || since < 0) {
        throw new ValidationError('Query parameter "since" must be a non-negative integer.');
      }

      const balls = await getBallsSince(matches, matchId, since);
      res.json({ balls });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/simulate',
    requireAuth(tokens),
    requireRole('admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const matchId = String(req.params.id);
        const parsed = SimulateBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid ball payload.');
        }

        const currentMatch = await matches.findMatchById(matchId);
        if (!currentMatch) {
          throw new NotFoundError(`Match "${matchId}" not found.`);
        }

        // Start from a realistic generated delivery, then overlay any explicit fields sent by admin.
        const defaults = generateDelivery(currentMatch);
        const body = parsed.data;
        const delivery: BallInput = {
          batsman: body?.batsman ?? defaults.batsman,
          bowler: body?.bowler ?? defaults.bowler,
          runsOffBat: body?.runsOffBat ?? defaults.runsOffBat,
          extras: body?.extras ?? defaults.extras,
          extraType: body?.extraType ?? defaults.extraType,
          isWicket: body?.isWicket ?? defaults.isWicket,
          wicketType:
            body?.wicketType !== undefined ? body.wicketType : (defaults.wicketType ?? null),
        };

        const result = await simulateBall(matches, req.user!.role, matchId, delivery, eventBus);

        // Fire-and-forget AI commentary & G2 summary so the HTTP response and WS
        // ball broadcast NEVER wait on external LLM latency.
        if (llm) {
          const aiDeps = { matches, llm, ...(eventBus ? { eventBus } : {}) };
          void generateAndBroadcastCommentary(aiDeps, result.ball);
          if (result.inningsComplete) {
            void generateAndBroadcastInningsSummary(aiDeps, matchId, result.ball.innings);
          }
        }

        // Automatically score predictions when an over or innings finishes.
        if (predictions && (result.overComplete || result.inningsComplete)) {
          await settleCompletedOver(predictions, eventBus, {
            matchId,
            innings: result.ball.innings,
            over: result.ball.over,
          });
        }

        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
