/**
 * Server settings — raw layer. This is the ONLY server file that touches the process
 * environment; everything else imports the validated `env` from `src/env.ts` (or, for
 * tooling that must not exit on invalid settings, `readRawEnv()` from here).
 *
 * Load order (first value wins, a real environment variable always wins):
 *   1. the real process environment
 *   2. `server/.env`           (project file, relative to the working directory)
 *   3. `<repo>/.env`           (shared root file, created from `.env.example`)
 * Set CRIMENET_SKIP_DOTENV=true to read only the real environment (used by tests).
 */
import dotenv from 'dotenv';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export type RawEnv = Record<string, string | undefined>;

/** Value used in `.env.example` for real external secrets; treated as "not set". */
export const PLACEHOLDER = 'REPLACE_ME';

/** Variables read by server tooling outside the validated schema (Prisma CLI, dev scripts). */
export const TOOLING_ENV_KEYS = ['DIRECT_URL', 'CRIMENET_ENV'] as const;

let dotenvLoaded = false;

function isTruthy(value: string | undefined): boolean {
  return ['true', '1', 'yes', 'on'].includes((value ?? '').trim().toLowerCase());
}

function loadDotenvOnce(): void {
  if (dotenvLoaded) return;
  dotenvLoaded = true;
  if (isTruthy(process.env.CRIMENET_SKIP_DOTENV)) return;
  // dotenv never overrides a variable that is already set, so the first file wins.
  dotenv.config({ path: resolve(process.cwd(), '.env'), quiet: true });
  dotenv.config({ path: resolve(process.cwd(), '../.env'), quiet: true });
}

/** A copy of the environment after the `.env` files have been loaded. */
export function readRawEnv(): RawEnv {
  loadDotenvOnce();
  return { ...process.env };
}

/** One variable, after the `.env` files have been loaded (blank = undefined). */
export function readEnvVar(name: string): string | undefined {
  const value = readRawEnv()[name];
  return value === undefined || value.trim() === '' ? undefined : value;
}

const TRACING_KEYS = ['LANGSMITH_TRACING', 'LANGSMITH_TRACING_V2', 'LANGCHAIN_TRACING', 'LANGCHAIN_TRACING_V2'];

/** The model library reads these by itself, and then copies every question and answer to its vendor. */
export function tracingProblems(raw: RawEnv): string[] {
  return TRACING_KEYS.filter((key) => isTruthy(raw[key]))
    .map((key) => `${key}: must be off, it sends the text of every model call to another company`);
}

/** Drops variables whose value is the `REPLACE_ME` placeholder, so they count as missing. */
export function stripPlaceholders(raw: RawEnv): RawEnv {
  const out: RawEnv = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value !== undefined && value.trim() === PLACEHOLDER) continue;
    out[key] = value;
  }
  return out;
}

/**
 * Docker-secrets convention: `<KEY>_FILE=/run/secrets/x` provides `<KEY>` from a file.
 * Only keys the caller knows about are resolved. Problems name the variable, never a value.
 */
export function resolveFileSecrets(
  raw: RawEnv,
  keys: readonly string[],
): { values: RawEnv; problems: string[] } {
  const values: RawEnv = { ...raw };
  const problems: string[] = [];
  for (const key of keys) {
    const fileVar = `${key}_FILE`;
    const file = raw[fileVar]?.trim();
    if (!file) continue;
    try {
      values[key] = readFileSync(file, 'utf8').trim();
    } catch {
      problems.push(`${fileVar}: the file it points to cannot be read`);
    }
  }
  return { values, problems };
}
