import { Router } from 'express';
import { z } from 'zod';
import type { AuthDeps } from '../../application/use-cases/auth.use-cases.js';
import { loginUser, signupUser } from '../../application/use-cases/auth.use-cases.js';
import { ValidationError } from '../../domain/errors.js';

const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(100),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export function createAuthRouter(deps: AuthDeps): Router {
  const router = Router();

  router.post('/signup', async (req, res, next) => {
    try {
      const parsed = SignupSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid signup payload.');
      }

      const result = await signupUser(deps, parsed.data);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid login payload.');
      }

      const result = await loginUser(deps, parsed.data);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
