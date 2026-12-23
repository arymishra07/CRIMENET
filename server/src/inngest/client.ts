import { Inngest } from 'inngest';
import { safeFetch } from '../utils/fetch.js';

/**
 * Singleton Inngest client.
 *
 * `id` must match the app ID in the Inngest dashboard.
 * All event types are defined in `types.ts` — never here.
 *
 * A job carries case ids and file names, and the queue is given what each step returned. Without
 * INNGEST_BASE_URL the library would use the vendor's cloud.
 */
export const inngest = new Inngest({ id: 'crimenet', fetch: safeFetch as typeof fetch });