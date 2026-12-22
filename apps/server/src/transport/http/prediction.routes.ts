import { Router } from 'express';
import { z } from 'zod';
import type { TokenService } from '../../application/ports/auth.port.js';
import type { MatchRepository } from '../../application/ports/match.port.js';
import type { PredictionRepository } from '../../application/ports/prediction.port.js';
import {
  getMatchLeaderboard,
  getMyPredictions,
  submitPrediction,
} from '../../application/use-cases/prediction.use-cases.js';
import { ValidationError } from '../../domain/errors.js';
import { requireAuth, type AuthenticatedRequest } from './auth.middleware.js';

const PredictionBodySchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export interface PredictionRouterDeps {
  matches: MatchRepository;
  predictions: PredictionRepository;
  tokens: TokenService;
}

export function createPredictionRouter({
  matches,
  predictions,
  tokens,
}: PredictionRouterDeps): Router {
  const router = Router();

  router.post(
    '/:id/predictions',
    requireAuth(tokens),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = PredictionBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError(
            parsed.error.issues[0]?.message ?? 'Invalid prediction payload.',
          );
        }

        const prediction = await submitPrediction(
          { matches, predictions },
          {
            matchId: String(req.params.id),
            userId: req.user!.userId,
            innings: parsed.data.innings,
            over: parsed.data.over,
            bucket: parsed.data.bucket,
          },
        );
        res.status(201).json({ prediction });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/:id/predictions/me',
    requireAuth(tokens),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const items = await getMyPredictions(
          { matches, predictions },
          String(req.params.id),
          req.user!.userId,
        );
        res.json({ predictions: items });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/:id/leaderboard', async (req, res, next) => {
    try {
      const leaderboard = await getMatchLeaderboard(
        { matches, predictions },
        String(req.params.id),
      );
      res.json({ leaderboard });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
