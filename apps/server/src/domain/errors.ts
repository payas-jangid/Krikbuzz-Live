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

export class UpstreamError extends AppError {
  constructor(message: string, cause?: unknown) {
    super(message, {
      code: 'UPSTREAM_ERROR',
      statusCode: 502,
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}
