/**
 * Reads from the ledger service. When the ledger cannot answer, the caller gets 503 and a plain
 * message: never an empty list or a "not verified" that only means "could not ask".
 */
import { env } from '../env.js';
import { AppError } from '../types/app-error.js';
import { serviceHeaders } from '../utils/service-headers.js';
import { safeFetch } from '../utils/fetch.js';
import { logger } from '../utils/logger.js';

const unavailable = () => AppError.serviceUnavailable(503, 'The ledger could not be reached, so nothing was checked.');

/** `null` when the ledger has no such entry. */
export async function ledgerRead<T = unknown>(path: string): Promise<T | null> {
  let response: Response;
  try {
    response = await safeFetch(`${env.LEDGER_SERVICE_URL}${path}`, { headers: serviceHeaders(), signal: AbortSignal.timeout(10000) });
  } catch (err) {
    logger.warn({ err, path }, 'ledger unreachable');
    throw unavailable();
  }
  if (response.status === 404) return null;
  if (!response.ok) {
    logger.warn({ status: response.status, path }, 'ledger read failed');
    throw unavailable();
  }
  return (await response.json()) as T;
}
