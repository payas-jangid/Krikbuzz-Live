import type { PublicUser } from '../../domain/entities.js';
import { toPublicUser } from '../../domain/entities.js';
import { ConflictError, UnauthorizedError, ValidationError } from '../../domain/errors.js';
import type {
  PasswordHasher,
  TokenPayload,
  TokenService,
  UserRepository,
} from '../ports/auth.port.js';

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export interface AuthDeps {
  users: UserRepository;
  hasher: PasswordHasher;
  tokens: TokenService;
}

/**
 * Registers a new user.
 * Public signup ALWAYS assigns the "fan" role on the server — callers cannot
 * escalate themselves to "admin" by sending a role field in the request body.
 */
export async function signupUser(
  deps: AuthDeps,
  input: { email: string; password: string; name: string },
): Promise<AuthResponse> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();

  if (!email || !email.includes('@')) {
    throw new ValidationError('A valid email address is required.');
  }
  if (input.password.length < 6) {
    throw new ValidationError('Password must be at least 6 characters.');
  }
  if (name.length < 1) {
    throw new ValidationError('Name is required.');
  }

  const existing = await deps.users.findByEmail(email);
  if (existing) {
    throw new ConflictError('An account with this email already exists.');
  }

  const passwordHash = await deps.hasher.hash(input.password);
  const created = await deps.users.create({
    email,
    passwordHash,
    name,
    role: 'fan',
  });

  const user = toPublicUser(created);
  const token = deps.tokens.sign(user);
  return { token, user };
}

/**
 * Verifies credentials and issues a signed Bearer JWT.
 * Returns the same generic message whether the email or password is wrong so
 * callers cannot probe which email addresses exist in the database.
 */
export async function loginUser(
  deps: AuthDeps,
  input: { email: string; password: string },
): Promise<AuthResponse> {
  const email = input.email.trim().toLowerCase();
  if (!email || !input.password) {
    throw new ValidationError('Email and password are required.');
  }

  const found = await deps.users.findByEmail(email);
  if (!found) {
    throw new UnauthorizedError('Invalid email or password.');
  }

  const matches = await deps.hasher.verify(input.password, found.passwordHash);
  if (!matches) {
    throw new UnauthorizedError('Invalid email or password.');
  }

  const user = toPublicUser(found);
  const token = deps.tokens.sign(user);
  return { token, user };
}

/**
 * Parses and verifies an HTTP Authorization: Bearer <token> header.
 */
export function authenticateBearerToken(
  tokens: TokenService,
  authHeader: string | undefined,
): TokenPayload {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or malformed Bearer token.');
  }

  const rawToken = authHeader.slice('Bearer '.length).trim();
  if (!rawToken) {
    throw new UnauthorizedError('Missing Bearer token.');
  }

  return tokens.verify(rawToken);
}
