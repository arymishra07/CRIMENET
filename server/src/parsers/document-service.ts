import { AppError } from '../types/app-error.js';

/**
 * What a refusal of the document service means. Codes 400, 413, 422 and 423 (locked with a password) are about the file: the same bytes are
 * refused again, so its reason is passed on as it is. Anything else may be over at the next try.
 */
export async function refusalOf(response: Response, what: string): Promise<Error> {
  const text = await response.text().catch(() => '');
  if (![400, 413, 422, 423].includes(response.status)) return new Error(`${what} failed: ${response.status} ${text.slice(0, 300)}`);
  let detail: unknown;
  try {
    detail = (JSON.parse(text) as { detail?: unknown }).detail;
  } catch {
    // The status alone says enough.
  }
  return AppError.unprocessable(response.status, typeof detail === 'string' ? detail.slice(0, 300) : 'The file could not be read: it is damaged or locked');
}
