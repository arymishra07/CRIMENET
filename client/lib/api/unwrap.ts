import { AppError } from './error';

export interface ApiResult {
  data?: { data?: unknown };
  error?: { message?: string };
  response?: { status?: number };
}

/** The answer's data. A refusal or an unexpected shape is an error, never an empty result. */
export function unwrap<T>(result: ApiResult, isValid: (value: T) => boolean): T {
  const status = result.response?.status ?? 0;
  if (result.error) throw new AppError(result.error.message ?? 'The request failed.', status);
  const value = result.data?.data as T | undefined;
  if (!value || !isValid(value)) throw new AppError('The server sent an unexpected response.', status);
  return value;
}
