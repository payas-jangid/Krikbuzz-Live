/**
 * Pure domain error hierarchy.
 * Transport maps each error to its HTTP status code in one place (error-handler.ts)
 * so use-cases and domain rules never import Express or know about HTTP responses.
 */
export class AppError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(message: string, options: { code: string; statusCode: number; cause?: unknown }) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = this.constructor.name;
    this.code = options.code;
    this.statusCode = options.statusCode;
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, { code: 'VALIDATION_ERROR', statusCode: 400 });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required.') {
    super(message, { code: 'UNAUTHORIZED', statusCode: 401 });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action.') {
    super(message, { code: 'FORBIDDEN', statusCode: 403 });
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super(message, { code: 'NOT_FOUND', statusCode: 404 });
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, { code: 'CONFLICT', statusCode: 409 });
  }
}

export class UnprocessableEntityError extends AppError {
  constructor(message: string, code = 'MODERATION_BLOCKED') {
    super(message, { code, statusCode: 422 });
  }
}

export class RateLimitError extends AppError {
  readonly retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds: number) {
    super(message, { code: 'RATE_LIMITED', statusCode: 429 });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class UpstreamError extends AppError {
  constructor(message: string, cause?: unknown) {
    super(message, {
      code: 'UPSTREAM_ERROR',
      statusCode: 502,
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}
