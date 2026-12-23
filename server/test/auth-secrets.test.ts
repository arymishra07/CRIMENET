/** What stays readable when the sign-in secret is changed and the old one is kept, or is not kept. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { devEmail } from '../src/auth/dev-accounts.js';
import { formatEnvIssues, parseEnv } from '../src/config/env-schema.js';
import { addOfficer, codeFor, emptyStore, memoryAuth, memoryDb } from './helpers/sign-in.js';

const store = emptyStore();
mock.module('../src/lib/db.js', () => ({ default: memoryDb(store) }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async () => {};
  return { audit: { record, recordRead: record }, logAuditAction: record };
});

const { env } = await import('../src/env.js');
const saved = { mfa: env.REQUIRE_MFA, dev: env.AUTH_DEV_LOGIN };
env.AUTH_DEV_LOGIN = true;
env.REQUIRE_MFA = true;
afterAll(() => {
  env.REQUIRE_MFA = saved.mfa;
  env.AUTH_DEV_LOGIN = saved.dev;
});

const FIRST = 'invented-first-value-0123456789abcdef';
const SECOND = 'invented-second-value-0123456789abcdef';
const THIRD = 'invented-third-value-0123456789abcdef';
const BASE = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db', BETTER_AUTH_SECRET: FIRST, BETTER_AUTH_URL: 'http://localhost:3000',
  INTERNAL_SERVICE_KEY: 'k'.repeat(32), GATEWAY_SECRET_TOKEN: 't'.repeat(16), S3_ENDPOINT: 'http://localhost:9000', S3_BUCKET: 'b',
  S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 's',
};
/** The server as it starts with these settings. */
const start = async (secrets?: string, secret = FIRST) => {
  const parsed = parseEnv({ ...BASE, BETTER_AUTH_SECRET: secret, ...(secrets ? { BETTER_AUTH_SECRETS: secrets } : {}) });
  if (!parsed.success) throw new Error('settings refused');
  return memoryAuth(store, { secret: parsed.data.BETTER_AUTH_SECRET, secrets: parsed.data.BETTER_AUTH_SECRETS });
};
type Server = Awaited<ReturnType<typeof start>>;
const TOTP = '/two-factor/verify-totp';
const BACKUP = '/two-factor/verify-backup-code';

beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  addOfficer(store, 'u1', devEmail('INSPECTOR'));
});

const signedIn = async (server: Server) => {
  const officer = server.browser();
  expect((await officer.signIn('INSPECTOR')).status).toBe(200);
  return officer;
};
async function enrolled(server: Server) {
  const officer = await signedIn(server);
  const { body } = await officer.post('/two-factor/enable');
  expect((await officer.post(TOTP, { code: await codeFor(body.totpURI) })).status).toBe(200);
  return { officer, uri: body.totpURI as string, backupCodes: body.backupCodes as string[] };
}

describe('a new sign-in secret with the old one kept', () => {
  it('ends every sign-in, because the cookie is checked with the newest value only', async () => {
    const { officer } = await enrolled(await start());
    const changed = await start(`1:${SECOND}`);
    expect(await changed.auth.api.getSession({ headers: officer.headers() })).toBeNull();
    // The row is still there, and its token still opens it when it is sent without a signature.
    expect(store['session']).toHaveLength(1);
    const bearer = new Headers({ authorization: `Bearer ${store['session']![0]!['token']}` });
    expect((await changed.auth.api.getSession({ headers: bearer }))?.user.id).toBe('u1');
  });

  it('keeps authenticators and backup codes working', async () => {
    const { uri, backupCodes } = await enrolled(await start());
    const officer = await signedIn(await start(`1:${SECOND}`));
    expect((await officer.post(TOTP, { code: await codeFor(uri) })).status).toBe(200);
    expect((await officer.post(BACKUP, { code: backupCodes[0] })).status).toBe(200);
    expect((await officer.post(BACKUP, { code: backupCodes[0] })).status).toBe(401);
  });

  it('rewrites the backup codes when one is used, and the authenticator only when it is replaced', async () => {
    const { uri, backupCodes } = await enrolled(await start());
    const officer = await signedIn(await start(`1:${SECOND}`));
    const row = store['twoFactor']![0]!;
    await officer.post(TOTP, { code: await codeFor(uri) });
    await officer.post(BACKUP, { code: backupCodes[0] });
    expect(row['backupCodes']).toStartWith('$ba$1$');
    expect(row['secret']).not.toStartWith('$ba$');

    const { body: change } = await officer.post('/second-factor/replace/start');
    expect((await officer.post('/second-factor/replace/confirm', { changeId: change.changeId, code: await codeFor(change.totpURI) })).status).toBe(200);
    expect(store['twoFactor']![0]!['secret']).toStartWith('$ba$1$');
    // From here on the first value is not needed for this account.
    const later = await signedIn(await start(`1:${SECOND}`, SECOND));
    expect((await later.post(TOTP, { code: await codeFor(change.totpURI) })).status).toBe(200);
    // The list itself has to stay: what is stored names its number.
    const withoutList = await signedIn(await start(undefined, SECOND));
    expect((await withoutList.post(TOTP, { code: await codeFor(change.totpURI) })).status).toBe(500);
  });

  it('works a second time, with three values in use', async () => {
    const old = await enrolled(await start());
    const second = await start(`1:${SECOND}`);
    addOfficer(store, 'u2', devEmail('ANALYST'));
    const analyst = second.browser();
    await analyst.signIn('ANALYST');
    const { body } = await analyst.post('/two-factor/enable');
    await analyst.post(TOTP, { code: await codeFor(body.totpURI) });

    const third = await start(`2:${THIRD},1:${SECOND}`);
    expect((await (await signedIn(third)).post(TOTP, { code: await codeFor(old.uri) })).status).toBe(200);
    const again = third.browser();
    await again.signIn('ANALYST');
    expect((await again.post(TOTP, { code: await codeFor(body.totpURI) })).status).toBe(200);
  });
});

describe('a new sign-in secret with the old one thrown away', () => {
  it('locks out every account whose authenticator was stored with it', async () => {
    const { uri, backupCodes } = await enrolled(await start());
    const officer = await signedIn(await start(undefined, SECOND));
    expect((await officer.post(TOTP, { code: await codeFor(uri) })).status).toBe(500);
    expect((await officer.post(BACKUP, { code: backupCodes[0] })).status).toBe(500);
  });
});

describe('BETTER_AUTH_SECRETS', () => {
  const refused = (value: string, more: Record<string, string> = {}) => {
    const raw = { ...BASE, ...more, BETTER_AUTH_SECRETS: value };
    const result = parseEnv(raw);
    return result.success ? null : formatEnvIssues(result.error.issues, raw);
  };

  it('is read newest first and reaches the sign-in library', async () => {
    const parsed = parseEnv({ ...BASE, BETTER_AUTH_SECRETS: ` 2:${SECOND} , 1:${THIRD} ` });
    expect(parsed.success && parsed.data.BETTER_AUTH_SECRETS).toEqual([{ version: 2, value: SECOND }, { version: 1, value: THIRD }]);
    const { signInSecrets } = await import('../src/lib/auth.js');
    expect(signInSecrets({ BETTER_AUTH_SECRET: FIRST, BETTER_AUTH_SECRETS: undefined })).toEqual({ secret: FIRST });
    expect(signInSecrets({ BETTER_AUTH_SECRET: FIRST, BETTER_AUTH_SECRETS: [{ version: 1, value: SECOND }] })).toEqual({ secret: FIRST, secrets: [{ version: 1, value: SECOND }] });
  });

  it('refuses a wrong form, a short value and a number used twice, and never shows a value', () => {
    for (const value of [SECOND, `x:${SECOND}`, `-1:${SECOND}`, `1:${SECOND},`, '1:short-secret', `1:${SECOND},1:${THIRD}`]) {
      const message = refused(value)!;
      expect(message).toContain('BETTER_AUTH_SECRETS');
      for (const hidden of [SECOND, THIRD, 'short-secret']) expect(message).not.toContain(hidden);
    }
  });

  it('refuses the local-development value in production', () => {
    const production = {
      NODE_ENV: 'production', NEO4J_PASSWORD: 'n'.repeat(16), INNGEST_EVENT_KEY: 'real-event-key', INNGEST_SIGNING_KEY: 'real-signing-key',
      BETTER_AUTH_URL: 'https://crimenet.example.test', CLIENT_URL: 'https://crimenet.example.test',
    };
    expect(refused(`1:${SECOND}`, production)).toBeNull();
    expect(refused(`1:dev-only-${SECOND}`, production)).toContain('BETTER_AUTH_SECRETS');
  });
});
