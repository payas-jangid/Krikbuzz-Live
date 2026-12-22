import { Router } from 'express';
import { z } from 'zod';
import type { EventBus } from '../../application/ports/event-bus.port.js';
import type { LlmProvider } from '../../application/ports/llm.port.js';
import type { MatchRepository } from '../../application/ports/match.port.js';
import { askTheMatch } from '../../application/use-cases/ai.use-cases.js';
import { ValidationError } from '../../domain/errors.js';

const AskBodySchema = z.object({
  question: z.string(),
});

export interface AiRouterDeps {
  matches: MatchRepository;
  llm: LlmProvider;
  eventBus?: EventBus;
}

export function createAiRouter({ matches, llm, eventBus }: AiRouterDeps): Router {
  const router = Router();

  /**
   * Required contract:
   *   POST /api/matches/:id/ask { question } -> { "answer": "..." }
   * Strictly grounded in stored DB ball data; refuses unanswerable questions.
   */
  router.post('/:id/ask', async (req, res, next) => {
    try {
      const parsed = AskBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid ask payload.');
      }

      const result = await askTheMatch(
        { matches, llm, ...(eventBus ? { eventBus } : {}) },
        String(req.params.id),
        parsed.data.question,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
