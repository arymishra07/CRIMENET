/**
 * Ledger Service v2 client — production-ready with timeouts, retries,
 * idempotency keys, and a simple circuit breaker.
 *
 * Anchor failures are NEVER blocking — the intake pipeline proceeds even if
 * the ledger service is unavailable. A SecurityAlert is raised and an Inngest
 * retry is queued via the OutboxEvent table.
 */
import { env } from '../env.js';
import { serviceHeaders } from '../utils/service-headers.js';
import { safeFetch } from '../utils/fetch.js';
import { logger } from '../utils/logger.js';
import { raiseSystemAlert } from '../insider/system-alert.js';

const LEDGER_URL = env.LEDGER_SERVICE_URL;
const TIMEOUT_MS = 5000;
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 300;

// Simple in-process circuit breaker: open after 3 consecutive failures,
// half-open after 30 s. Rejects immediately when open.
let failureCount = 0;
let circuitOpenAt: number | null = null;
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_OPEN_MS = 30_000;

function isCircuitOpen(): boolean {
  if (circuitOpenAt === null) return false;
  if (Date.now() - circuitOpenAt > CIRCUIT_OPEN_MS) {
    // Half-open: allow one request through
    circuitOpenAt = null;
    failureCount = 0;
    return false;
  }
  return true;
}

function recordSuccess() {
  failureCount = 0;
  circuitOpenAt = null;
}

function recordFailure() {
  failureCount++;
  if (failureCount >= CIRCUIT_FAILURE_THRESHOLD) {
    circuitOpenAt = Date.now();
  }
}

async function fetchWithTimeout(url: string, opts: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await safeFetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithRetry(url: string, opts: RequestInit): Promise<Response> {
  if (isCircuitOpen()) {
    throw new Error('Ledger service circuit breaker is OPEN — skipping request');
  }
  let lastErr: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      if (attempt > 0) await new Promise(r => setTimeout(r, RETRY_DELAY_MS * attempt));
      const res = await fetchWithTimeout(url, opts);
      // A ledger that answers with a server error is not a working ledger.
      if (res.status >= 500) recordFailure();
      else recordSuccess();
      return res;
    } catch (err) {
      lastErr = err;
    }
  }
  recordFailure();
  throw lastErr;
}

/** The ledger refuses any other type, and a refused anchor is silently lost. */
export const ANCHOR_TYPES = [
  'EVIDENCE_HASH', 'AUDIT_BATCH', 'GRAPH_SNAPSHOT', 'WARRANT_GRANT', 'WARRANT_REVOKE', 'ARTIFACT_HASH',
  'ER_DECISION', 'EXPORT_MANIFEST', 'ACCESS_DECISION', 'DOWNLOAD_RECEIPT', 'COURT_ERASURE',
  'DIRECT_ACCESS_BATCH',
] as const;

export interface AnchorPayload {
  type: (typeof ANCHOR_TYPES)[number];
  resourceType: string;
  resourceId?: string | null;
  version?: number;
  payloadHash: string;
  idempotencyKey?: string;
}

export interface AnchorResponse {
  status: 'anchored' | 'duplicate' | 'tamper';
  seq: number;
  id: string;
  entryHash: string;
}

/**
 * Anchor a payload hash on the ledger chain.
 * Returns null instead of throwing on network failures (caller decides how to handle).
 */
export async function anchorOnLedger(payload: AnchorPayload): Promise<AnchorResponse | null> {
  try {
    const res = await fetchWithRetry(`${LEDGER_URL}/anchor`, {
      method: 'POST',
      headers: serviceHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });

    if (res.status === 409) {
      const data = await res.json() as any;
      // The ledger already holds a different hash for this thing. Someone has to look.
      await raiseSystemAlert('LEDGER_TAMPER', 'CRITICAL', `${payload.resourceType}:${payload.resourceId ?? payload.type}`, {
        anchorType: payload.type,
        resourceId: payload.resourceId ?? null,
      }).catch((err) => logger.error(err, '[ledger] The conflicting hash could not be raised as an alert'));
      throw new Error(`TAMPER_DETECTED: ${data.error}`);
    }

    if (!res.ok) {
      throw new Error(`Ledger anchor failed: ${res.status} ${await res.text()}`);
    }

    return await res.json() as AnchorResponse;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('TAMPER_DETECTED')) throw err;
    // Network / timeout / circuit-open failures and refusals return null, and say why.
    logger.warn({ type: payload.type, err: err instanceof Error ? err.message : String(err) }, '[ledger] anchor not written');
    return null;
  }
}

export interface LedgerBatch {
  seq: number;
  resourceId: string | null;
  payloadHash: string;
}

/** Every anchored entry of one type, oldest first. null when the ledger cannot be asked. */
export async function listLedgerBatches(type: AnchorPayload['type']): Promise<LedgerBatch[] | null> {
  try {
    const all: LedgerBatch[] = [];
    for (;;) {
      const after = all.at(-1)?.seq ?? 0;
      const res = await fetchWithRetry(`${LEDGER_URL}/anchor/batches?type=${type}&after=${after}`, { headers: serviceHeaders() });
      if (!res.ok) throw new Error(`Ledger answered ${res.status}`);
      // An older ledger service does not know `after` and sends the same page again.
      const page = ((await res.json()) as { entries: LedgerBatch[] }).entries.filter((entry) => entry.seq > after);
      all.push(...page);
      if (page.length < 10_000) return all;
    }
  } catch (err) {
    logger.warn({ type, err: err instanceof Error ? err.message : String(err) }, '[ledger] batches not read');
    return null;
  }
}

export interface WarrantVerifyResult {
  hasAccess: boolean;
  warrantId?: string;
  ledgerEntrySeq?: number;
  expiresAt?: string;
  reason?: string;
}

/** Verify an active warrant from the ledger service (with 60s in-process cache). */
const warrantCache = new Map<string, { result: WarrantVerifyResult; cachedAt: number }>();
const CACHE_TTL_MS = 60_000;

export async function verifyWarrantOnLedger(
  caseId: string, resource: string, userId: string
): Promise<WarrantVerifyResult> {
  const key = `${caseId}:${resource}:${userId}`;
  const cached = warrantCache.get(key);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return cached.result;
  }

  const params = new URLSearchParams({ caseId, resource, userId });
  const res = await fetchWithRetry(`${LEDGER_URL}/warrant/verify?${params}`, {
    headers: serviceHeaders(),
  });

  if (!res.ok) {
    throw new Error(`Ledger warrant verify failed: ${res.status}`);
  }

  const result = await res.json() as WarrantVerifyResult;
  warrantCache.set(key, { result, cachedAt: Date.now() });
  return result;
}

/** Invalidate the warrant cache for a specific key (call after grant/revoke). */
export function invalidateWarrantCache(caseId: string, resource: string, userId: string) {
  warrantCache.delete(`${caseId}:${resource}:${userId}`);
}

export async function grantWarrantOnLedger(opts: {
  caseId: string;
  resource: string;
  grantedToId: string;
  grantedById: string;
  legalBasis?: string;
  orderReference?: string;
  expiresAt?: Date;
  ledgerEntrySeq?: number;
}): Promise<{ id: string; grantedAt: string }> {
  const res = await fetchWithRetry(`${LEDGER_URL}/warrant/grant`, {
    method: 'POST',
    headers: serviceHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      ...opts,
      expiresAt: opts.expiresAt?.toISOString(),
    }),
  });
  if (!res.ok) throw new Error(`Ledger grant-warrant failed: ${res.status} ${await res.text()}`);
  return await res.json() as any;
}

export async function revokeWarrantOnLedger(warrantId: string): Promise<void> {
  const res = await fetchWithRetry(`${LEDGER_URL}/warrant/revoke/${warrantId}`, {
    method: 'POST',
    headers: serviceHeaders(),
  });
  // 404: the ledger holds no active grant under this id, which is what a revoke is meant to leave.
  if (!res.ok && res.status !== 404) throw new Error(`Ledger revoke-warrant failed: ${res.status}`);
}

export async function getProofFromLedger(entryId: string): Promise<unknown> {
  const res = await fetchWithRetry(`${LEDGER_URL}/anchor/proof/${entryId}`, {
    headers: serviceHeaders(),
  });
  if (!res.ok) throw new Error(`Ledger proof fetch failed: ${res.status}`);
  return res.json();
}