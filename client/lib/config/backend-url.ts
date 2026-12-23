/**
 * Resolves the backend origin used by the Next.js `/api/*` rewrite.
 *
 * - Unset or blank -> local default (the server's default PORT is 4000).
 * - Set -> must be an absolute http(s) URL; a trailing slash is removed.
 * - Anything else -> throws, so a typo fails the build instead of producing
 *   a rewrite to `undefined/api/:path*` (baseline defect).
 */
export const DEFAULT_BACKEND_URL = 'http://localhost:4000';

export function resolveBackendUrl(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value) return DEFAULT_BACKEND_URL;

  // Messages name the variable only; the value is never echoed.
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('BACKEND_URL must be an absolute http(s) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('BACKEND_URL must use http or https');
  }
  return value.replace(/\/+$/, '');
}
