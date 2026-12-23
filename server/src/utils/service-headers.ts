import { env } from '../env.js';

export function serviceHeaders(extraHeaders: Record<string, string> = {}) {
  return {
    'X-Internal-Service-Key': env.INTERNAL_SERVICE_KEY,
    ...extraHeaders,
  };
}
