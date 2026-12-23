export class AppError extends Error {

  public readonly statusCode: number;


  public readonly details?: unknown;

  private constructor(statusCode: number, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.details = details;

    Object.setPrototypeOf(this, new.target.prototype);
  }

  static badRequest(
    statusCode = 400,
    message = 'Bad request',
    details?: unknown,
  ): AppError {
    return new AppError(statusCode, message, details);
  }

  static unauthorized(statusCode = 401, message = 'Unauthorized'): AppError {
    return new AppError(statusCode, message);
  }

  
  static forbidden(statusCode = 403, message = 'Forbidden'): AppError {
    return new AppError(statusCode, message);
  }

  static notFound(statusCode = 404, message = 'Not found'): AppError {
    return new AppError(statusCode, message);
  }

  static conflict(statusCode = 409, message = 'Conflict'): AppError {
    return new AppError(statusCode, message);
  }

  static unprocessable(
    statusCode = 422,
    message = 'Unprocessable entity',
    details?: unknown,
  ): AppError {
    return new AppError(statusCode, message, details);
  }

  static tooManyRequests(
    statusCode = 429,
    message = 'Too many requests',
  ): AppError {
    return new AppError(statusCode, message);
  }


  /** The request was fine; the work did not finish in the time allowed. */
  static timedOut(message: string): AppError {
    return new AppError(408, message);
  }

  static internal(
    statusCode = 500,
    message = 'Internal server error',
  ): AppError {
    return new AppError(statusCode, message);
  }

  /** A feature whose settings are missing. Names the variables, never a value. */
  static notConfigured(feature: string, missing: string[]): AppError {
    return new AppError(503, `${feature} is not configured. Set ${missing.join(', ')}.`, {
      code: 'NOT_CONFIGURED',
      feature,
      missing,
    });
  }

  static serviceUnavailable(
    statusCode = 503,
    message = 'Service unavailable',
  ): AppError {
    return new AppError(statusCode, message);
  }
}
