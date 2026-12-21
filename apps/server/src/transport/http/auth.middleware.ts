import type { NextFunction, Request, Response } from 'express';
import type { TokenPayload, TokenService } from '../../application/ports/auth.port.js';
import { authenticateBearerToken } from '../../application/use-cases/auth.use-cases.js';
import type { UserRole } from '../../domain/entities.js';
import { ForbiddenError } from '../../domain/errors.js';

export interface AuthenticatedRequest extends Request {
  user?: TokenPayload;
}

/**
 * Verifies the Authorization: Bearer <token> header and attaches req.user.
 */
export function requireAuth(tokens: TokenService) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    try {
      req.user = authenticateBearerToken(tokens, req.headers.authorization);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Server-side RBAC check. Must run after requireAuth.
 */
export function requireRole(expectedRole: UserRole) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user || req.user.role !== expectedRole) {
      next(new ForbiddenError(`Role "${expectedRole}" is required for this endpoint.`));
      return;
    }
    next();
  };
}
