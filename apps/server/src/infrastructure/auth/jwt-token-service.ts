import jwt from 'jsonwebtoken';
import type { TokenPayload, TokenService } from '../../application/ports/auth.port.js';
import type { PublicUser, UserRole } from '../../domain/entities.js';
import { UnauthorizedError } from '../../domain/errors.js';

interface RawJwtClaims {
  sub?: unknown;
  email?: unknown;
  name?: unknown;
  role?: unknown;
}

/**
 * HS256 JWT Bearer token service.
 * Tokens embed only non-sensitive identity claims (userId, email, name, role)
 * so auth middleware can verify identity without hitting PostgreSQL on every request.
 */
export class JwtTokenService implements TokenService {
  private readonly secret: string;
  private readonly expiresIn: NonNullable<jwt.SignOptions['expiresIn']>;

  constructor(secret: string, expiresIn: NonNullable<jwt.SignOptions['expiresIn']> = '7d') {
    this.secret = secret;
    this.expiresIn = expiresIn;
  }

  sign(user: PublicUser): string {
    return jwt.sign(
      {
        email: user.email,
        name: user.name,
        role: user.role,
      },
      this.secret,
      {
        algorithm: 'HS256',
        subject: user.id,
        expiresIn: this.expiresIn,
      },
    );
  }

  verify(token: string): TokenPayload {
    try {
      const decoded = jwt.verify(token, this.secret, {
        algorithms: ['HS256'],
      }) as RawJwtClaims;

      const userId = typeof decoded.sub === 'string' ? decoded.sub : '';
      const email = typeof decoded.email === 'string' ? decoded.email : '';
      const name = typeof decoded.name === 'string' ? decoded.name : '';
      const role: UserRole | null =
        decoded.role === 'admin' || decoded.role === 'fan' ? decoded.role : null;

      if (!userId || !email || !name || !role) {
        throw new UnauthorizedError('Invalid token payload.');
      }

      return { userId, email, name, role };
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        throw err;
      }
      throw new UnauthorizedError('Invalid or expired Bearer token.');
    }
  }
}
