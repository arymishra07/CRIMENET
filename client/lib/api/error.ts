/**
 * Error thrown by client data hooks when an API call fails.
 * Carries the HTTP status so callers (error boundaries, toasts) can branch on it.
 */
export class AppError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}
