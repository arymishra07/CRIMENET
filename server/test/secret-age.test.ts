/** How old the sign-in secret is: said in days, without the value. */
import { describe, expect, it } from 'bun:test';
import { ENV_DOCS } from '../src/config/env-docs.js';
import { fillEnv } from '../src/config/env-file.js';
import { formatEnvIssues, parseEnv } from '../src/config/env-schema.js';
import { checkReadiness } from '../src/health/readiness.js';
import { secretStates } from '../src/health/secret-age.js';

const KEY = 'invented-service-key-0123456789abcdef';
const BASE = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db', BETTER_AUTH_SECRET: 'invented-sign-in-value-0123456789abcdef', BETTER_AUTH_URL: 'http://localhost:3000',
  INTERNAL_SERVICE_KEY: KEY, GATEWAY_SECRET_TOKEN: 't'.repeat(16), S3_ENDPOINT: 'http://localhost:9000', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 's',
};
const NOW = Date.UTC(2026, 11, 23, 9);
const states = (more: Record<string, string> = {}) => {
  const parsed = parseEnv({ ...BASE, ...more });
  if (!parsed.success) throw new Error(formatEnvIssues(parsed.error.issues));
  return secretStates(parsed.data, NOW);
};

describe('the age of the sign-in secret', () => {
  it('is told in days, with a warning after 180', () => {
    expect(states({ BETTER_AUTH_SECRET_SET_ON: '2026-12-13' }).sign_in).toEqual({ age_days: 10, state: 'ok' });
    expect(states({ BETTER_AUTH_SECRET_SET_ON: '2026-06-26' }).sign_in).toEqual({ age_days: 180, state: 'ok' });
    expect(states({ BETTER_AUTH_SECRET_SET_ON: '2026-06-25' }).sign_in).toEqual({ age_days: 181, state: 'change_due' });
  });

  it('is said to be unknown where nobody wrote it down', () => {
    expect(states().sign_in).toEqual({ age_days: null, state: 'not_known' });
    expect(states({ BETTER_AUTH_SECRET_SET_ON: '2027-01-05' }).sign_in).toEqual({ age_days: null, state: 'not_known' });
  });

  it('is in the readiness report and makes nothing unready', async () => {
    const report = await checkReadiness({ services: { postgres: async () => {} }, features: {}, secrets: states({ BETTER_AUTH_SECRET_SET_ON: '2025-01-01' }) }, () => {});
    expect(report.status).toBe('ok');
    expect(report.secrets).toEqual({ sign_in: { age_days: 721, state: 'change_due' } });
    expect(JSON.stringify(report)).not.toContain('invented');
  });

  it('starts on the day a new installation makes the secret', () => {
    const { text } = fillEnv('BETTER_AUTH_SECRET=\nBETTER_AUTH_SECRET_SET_ON=\n', undefined, ['BETTER_AUTH_SECRET']);
    expect(text).toContain(`BETTER_AUTH_SECRET_SET_ON=${new Date().toISOString().slice(0, 10)}`);
    expect(fillEnv('', 'BETTER_AUTH_SECRET=kept\n', ['BETTER_AUTH_SECRET']).text).toBe('BETTER_AUTH_SECRET=kept\n');
    expect(ENV_DOCS.BETTER_AUTH_SECRET_SET_ON.group).toBe('optional');
  });
});

describe('the settings of a change', () => {
  it('take one earlier service key, which is not the present one', () => {
    expect(states({ INTERNAL_SERVICE_KEY_PREVIOUS: `${KEY}-old` }).service_key).toEqual({ change_open: true });
    expect(states({ INTERNAL_SERVICE_KEY_PREVIOUS: '' }).service_key).toEqual({ change_open: false });
    for (const wrong of [KEY, 'short']) {
      const parsed = parseEnv({ ...BASE, INTERNAL_SERVICE_KEY_PREVIOUS: wrong });
      expect(parsed.success).toBeFalse();
      if (!parsed.success) expect(parsed.error.issues.map(({ path }) => path[0])).toEqual(['INTERNAL_SERVICE_KEY_PREVIOUS']);
    }
  });

  it('take a real date only', () => {
    for (const wrong of ['yesterday', '2026-13-01', '23.12.2026']) expect(parseEnv({ ...BASE, BETTER_AUTH_SECRET_SET_ON: wrong }).success).toBeFalse();
  });
});
