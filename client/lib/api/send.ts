import { AppError } from './error';
import { apiClient } from './client';
import { INLINE_ERRORS } from './inline-errors';
import { unwrap, type ApiResult } from './unwrap';

/** Reads one address. A refusal is an error with the server's own words, shown on the page that asked. */
export async function read<T>(path: string, params: Record<string, string>, isValid: (value: T) => boolean): Promise<T> {
  return unwrap<T>((await apiClient.GET(path, { params: { path: params }, headers: INLINE_ERRORS })) as ApiResult, isValid);
}

/** Sends one change and returns what the server says about it. */
export async function send(method: 'POST' | 'PATCH', path: string, params: Record<string, string>, body?: object): Promise<string> {
  const result = (await apiClient[method](path, { params: { path: params }, ...(body && { body }), headers: INLINE_ERRORS })) as ApiResult & { data?: { message?: string } };
  if (result.error) throw new AppError(result.error.message ?? 'The request failed.', result.response?.status ?? 0);
  return result.data?.message ?? 'Done.';
}
