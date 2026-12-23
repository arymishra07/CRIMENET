/**
 * Client settings — the ONLY client module that reads `process.env`
 * (guarded by `server/test/no-direct-env-access.test.ts`).
 *
 * - `NEXT_PUBLIC_*` values are inlined by Next.js at build time, which only works for literal
 *   `process.env.NEXT_PUBLIC_X` reads; that is why every read below is spelled out.
 * - Readers are functions (not constants) so tests can change a variable between renders.
 * - `validateClientEnv()` runs from `next.config.ts`, so `next dev` / `next build` stop with a
 *   message naming every invalid variable. Values are never printed.
 */
import { resolveBackendUrl } from './backend-url';

/** Every variable the client reads (each one is documented in `client/.env.example`). */
export const CLIENT_ENV_KEYS = [
  'BACKEND_URL',
  'BETTER_AUTH_COOKIE_PREFIX',
  'NEXT_PUBLIC_APP_URL',
  'NEXT_PUBLIC_APP_ENV',
  'NEXT_PUBLIC_SANDBOX_MODE',
  'NEXT_PUBLIC_MAP_TILES_URL',
  'NEXT_PUBLIC_IN_BOUNDARY_HOSTS',
  'NEXT_PUBLIC_MAP_STYLE',
  'NEXT_PUBLIC_MAP_INITIAL_VIEW',
] as const;

export type ClientEnvKey = (typeof CLIENT_ENV_KEYS)[number];
type Raw = Partial<Record<ClientEnvKey, string | undefined>>;

export const DEFAULT_APP_URL = 'http://localhost:3000';
export const DEFAULT_COOKIE_PREFIX = 'crimenet';
const MAP_STYLES = ['dark', 'light', 'grayscale'];
const BOOL_VALUES = ['true', 'false', '1', '0', 'yes', 'no', ''];

function blankToUndefined(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v ? v : undefined;
}

/** Variables exposed to the browser bundle. */
export function readPublicEnv() {
  return {
    appUrl: blankToUndefined(process.env.NEXT_PUBLIC_APP_URL) ?? DEFAULT_APP_URL,
    appEnv: blankToUndefined(process.env.NEXT_PUBLIC_APP_ENV),
    sandboxMode: blankToUndefined(process.env.NEXT_PUBLIC_SANDBOX_MODE),
    mapTilesUrl: blankToUndefined(process.env.NEXT_PUBLIC_MAP_TILES_URL),
    inBoundaryHosts: blankToUndefined(process.env.NEXT_PUBLIC_IN_BOUNDARY_HOSTS),
    mapStyle: blankToUndefined(process.env.NEXT_PUBLIC_MAP_STYLE),
    mapInitialView: blankToUndefined(process.env.NEXT_PUBLIC_MAP_INITIAL_VIEW),
  };
}

/** Variables used only on the Next.js server / edge proxy (never shipped to the browser). */
export function readServerEnv() {
  return {
    backendUrl: resolveBackendUrl(process.env.BACKEND_URL),
    cookiePrefix: blankToUndefined(process.env.BETTER_AUTH_COOKIE_PREFIX) ?? DEFAULT_COOKIE_PREFIX,
  };
}

/** `true` / `1` / `yes` (any case) -> true. */
export function isTruthy(value: string | undefined): boolean {
  return ['true', '1', 'yes'].includes((value ?? '').trim().toLowerCase());
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Pure check of a set of raw values; returns one message per bad variable (names only). */
export function collectClientEnvErrors(raw: Raw): string[] {
  const errors: string[] = [];
  const v = (k: ClientEnvKey) => blankToUndefined(raw[k]);
  try {
    resolveBackendUrl(raw.BACKEND_URL);
  } catch {
    errors.push('BACKEND_URL: must be an absolute http(s) URL');
  }
  const appUrl = v('NEXT_PUBLIC_APP_URL');
  if (appUrl && !isHttpUrl(appUrl)) errors.push('NEXT_PUBLIC_APP_URL: must be an absolute http(s) URL');
  const style = v('NEXT_PUBLIC_MAP_STYLE');
  if (style && !MAP_STYLES.includes(style)) errors.push(`NEXT_PUBLIC_MAP_STYLE: must be one of ${MAP_STYLES.join(', ')}`);
  const sandbox = (raw.NEXT_PUBLIC_SANDBOX_MODE ?? '').trim().toLowerCase();
  if (!BOOL_VALUES.includes(sandbox)) errors.push('NEXT_PUBLIC_SANDBOX_MODE: must be true or false');
  const view = v('NEXT_PUBLIC_MAP_INITIAL_VIEW');
  if (view) {
    let ok = false;
    try {
      const parsed: unknown = JSON.parse(view);
      ok = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
    } catch {
      ok = false;
    }
    if (!ok) errors.push('NEXT_PUBLIC_MAP_INITIAL_VIEW: must be a JSON object such as {"longitude":77.1,"latitude":28.7,"zoom":10}');
  }
  return errors;
}

/** Throws one error naming every invalid client variable (used by next.config.ts). */
export function validateClientEnv(): void {
  const raw: Raw = {
    BACKEND_URL: process.env.BACKEND_URL,
    BETTER_AUTH_COOKIE_PREFIX: process.env.BETTER_AUTH_COOKIE_PREFIX,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_APP_ENV: process.env.NEXT_PUBLIC_APP_ENV,
    NEXT_PUBLIC_SANDBOX_MODE: process.env.NEXT_PUBLIC_SANDBOX_MODE,
    NEXT_PUBLIC_MAP_TILES_URL: process.env.NEXT_PUBLIC_MAP_TILES_URL,
    NEXT_PUBLIC_MAP_STYLE: process.env.NEXT_PUBLIC_MAP_STYLE,
    NEXT_PUBLIC_MAP_INITIAL_VIEW: process.env.NEXT_PUBLIC_MAP_INITIAL_VIEW,
  };
  const errors = collectClientEnvErrors(raw);
  if (errors.length > 0) {
    throw new Error(
      ['Invalid client settings (values are not shown):', ...errors.map((e) => `  - ${e}`),
        'Fix them in client/.env.local (see client/.env.example).'].join('\n'),
    );
  }
}
