/**
 * Readiness: can this deployment serve requests right now? Each dependency is probed for real.
 * The response carries states only. Failure text (hosts, ports, credentials in URLs) goes to
 * the log, not to an unauthenticated caller.
 */
import type { SecretStates } from './secret-age.js';

export type Probe = () => Promise<unknown>;

export interface ReadinessInput {
  /** Must answer for the deployment to count as ready. */
  services: Record<string, Probe>;
  /** Optional features: reported, never make the deployment unready. */
  features: Record<string, { configured: boolean; missing: string[] }>;
  /** A sentence about something that works, but not as well as it could. Shown with the features. */
  notes?: Record<string, () => Promise<string>>;
  /** An old secret is reported and makes nothing unready. */
  secrets?: SecretStates;
}

export interface ReadinessReport {
  status: 'ok' | 'degraded';
  services: Record<string, 'ok' | 'error'>;
  features: Record<string, string>;
  secrets?: Pick<SecretStates, 'sign_in'>;
}

const PROBE_TIMEOUT_MS = 3000;

async function withTimeout(probe: Probe, ms: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([probe(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkReadiness(
  input: ReadinessInput,
  onFailure: (service: string, error: unknown) => void,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<ReadinessReport> {
  const entries = await Promise.all(
    Object.entries(input.services).map(async ([name, probe]) => {
      try {
        await withTimeout(probe, timeoutMs);
        return [name, 'ok'] as const;
      } catch (error) {
        onFailure(name, error);
        return [name, 'error'] as const;
      }
    }),
  );
  const notes = await Promise.all(Object.entries(input.notes ?? {}).map(async ([name, note]) => {
    try {
      return [name, String(await withTimeout(note, timeoutMs))] as const;
    } catch (error) {
      onFailure(name, error);
      return [name, 'not known'] as const;
    }
  }));
  const features = Object.fromEntries(
    Object.entries(input.features).map(([name, state]) => [
      name,
      state.configured ? 'configured' : `not_configured: ${state.missing.join(', ')}`,
    ]),
  );
  return {
    status: entries.every(([, state]) => state === 'ok') ? 'ok' : 'degraded',
    services: Object.fromEntries(entries),
    features: { ...features, ...Object.fromEntries(notes) },
    ...(input.secrets ? { secrets: { sign_in: input.secrets.sign_in } } : {}),
  };
}
