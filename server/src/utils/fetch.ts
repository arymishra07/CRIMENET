import { env } from '../env.js';
import { logger } from './logger.js';
import { AppError } from '../types/app-error.js';
import { caseDataClass } from '../security/case-data.js';
import { isInBoundary } from '../config/boundary.js';

/**
 * Allowlist of hostnames that are permitted to receive outbound requests.
 * In airgapped mode, any host NOT on this list will cause an error to be thrown.
 * Extend this list via the EGRESS_ALLOWLIST env var (comma-separated) for custom deployments.
 */
const BUILTIN_ALLOWLIST = [
  'localhost',
  '127.0.0.1',
  '::1',
  // OpenAI-compatible endpoints
  'api.openai.com',
  // Pinecone
  'api.pinecone.io',
  // S3 / R2 compatible
  'amazonaws.com',
  'r2.cloudflarestorage.com',
];

function isHostAllowed(host: string): boolean {
  if (BUILTIN_ALLOWLIST.includes(host)) return true;
  if (host.endsWith('.pinecone.io')) return true;
  if (host.endsWith('.amazonaws.com')) return true;
  if (host.endsWith('.r2.cloudflarestorage.com')) return true;

  // Allow additional hosts from env
  if (env.EGRESS_ALLOWLIST) {
    const extra = env.EGRESS_ALLOWLIST.split(',').map(h => h.trim()).filter(Boolean);
    if (extra.includes(host) || extra.some(h => host.endsWith(`.${h}`))) return true;
  }

  return false;
}

const LEVELS: Record<string, number> = { NONE: 0, ROUTINE: 1, SENSITIVE: 2, RESTRICTED: 3 };
/** An unknown word counts as the strictest reading. */
const levelOf = (classification: string): number => LEVELS[classification] ?? 3;

/** Why this case's text may not be sent to this address, as a sentence for the officer. Null when it may. */
export async function whyItStays(url: string, declared?: string): Promise<string | null> {
  const host = new URL(url).hostname;
  if (isInBoundary(host, env.IN_BOUNDARY_HOSTS)) return null;
  const allowed = env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS;
  if (LEVELS[allowed] === LEVELS.RESTRICTED) return null;
  // NONE, or a value nobody knows: nothing goes out, whatever the caller says about it.
  if (!LEVELS[allowed]) return `Case text is not sent to services outside the network, so ${host} was not asked.`;
  const classification = (declared ?? (await caseDataClass())).toUpperCase();
  if (levelOf(classification) <= LEVELS[allowed]) return null;
  return `This case is marked ${classification.toLowerCase()}, so its text is not sent outside the network and ${host} was not asked.`;
}

/** Refuses when this case's text is more sensitive than what may be sent outside the network. */
export async function assertMayLeave(url: string, declared?: string): Promise<void> {
  const why = await whyItStays(url, declared);
  if (!why) return;
  logger.error(`[Egress] Data classification policy violation: blocked a request (max allowed: ${env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS}). ${why}`);
  throw AppError.forbidden(403, why);
}

/**
 * The only way this server makes a web request, to an outside provider or to one of its own services
 * (guarded by test/egress/one-way-out.test.ts).
 * What may leave depends on how sensitive the case is; `x-data-classification` overrides that.
 * In 'airgapped' mode, calls to non-allowlisted hosts are blocked with an error.
 * In 'restricted' mode, they proceed with a warning.
 * In 'open' mode, all calls pass through.
 * A redirect is an error: it would send the same data on to a host nobody checked.
 */
export async function safeFetch(
  url: string | URL | globalThis.Request,
  init?: RequestInit
): Promise<Response> {
  const urlStr =
    typeof url === 'string' ? url
    : url instanceof URL ? url.toString()
    : (url as Request).url;

  const host = new URL(urlStr).hostname;
  const allowed = isInBoundary(host, env.IN_BOUNDARY_HOSTS) || isHostAllowed(host);

  if (env.EGRESS_MODE === 'airgapped' && !allowed) {
    const msg = `[Egress] airgapped – blocked outbound call to non-allowlisted host: ${host}`;
    logger.error(msg);
    // Throw a plain Error (not AppError) so this works outside of HTTP request context too
    throw new Error(msg);
  }

  const headers = new Headers(init?.headers);
  const declared = headers.get('x-data-classification') ?? undefined;
  await assertMayLeave(urlStr, declared);

  if (!allowed && env.EGRESS_MODE === 'restricted') {
    logger.warn(`[Egress] restricted – outbound call to non-allowlisted host: ${host}`);
  }

  if (declared === undefined) return fetch(url, { ...init, redirect: 'error' });
  headers.delete('x-data-classification');
  return fetch(url, { ...init, headers, redirect: 'error' });
}
