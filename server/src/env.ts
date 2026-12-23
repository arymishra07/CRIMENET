/**
 * Server settings — the validated `env` object.
 *
 * Import `env` from here; never read `process.env` anywhere else (guarded by
 * `test/no-direct-env-access.test.ts`). The schema lives in `config/env-schema.ts`, the raw
 * loading (`.env` files, `_FILE` secrets) in `config/raw-env.ts`.
 *
 * On invalid settings the process exits with code 1 and a list naming every bad variable.
 * Values are never printed.
 */
import { ENV_KEYS, formatEnvIssues, parseEnv } from './config/env-schema.js';
import { readRawEnv, resolveFileSecrets, tracingProblems } from './config/raw-env.js';

export { envSchema, normaliseRawEnv, parseEnv, stringbool, formatEnvIssues } from './config/env-schema.js';
export type { Env } from './config/env-schema.js';

const { values: rawEnv, problems } = resolveFileSecrets(readRawEnv(), ENV_KEYS);
problems.push(...tracingProblems(rawEnv));
const parsed = parseEnv(rawEnv);

if (!parsed.success || problems.length > 0) {
  const lines: string[] = [];
  if (!parsed.success) lines.push(formatEnvIssues(parsed.error.issues, rawEnv));
  for (const p of problems) lines.push(`  - ${p}`);
  lines.push('Fix the variables above in .env (copy .env.example), then start again.');
  // Written synchronously to stderr: the async logger transport could lose it on exit.
  process.stderr.write(`${lines.join('\n')}\n`);
  process.exit(1);
}

export const env = parsed.data;
