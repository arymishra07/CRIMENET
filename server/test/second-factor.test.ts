/** Setting up and giving a second factor, against the real sign-in configuration. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { devEmail } from '../src/auth/dev-accounts.js';
import { addOfficer, codeFor, emptyStore, memoryAuth, memoryDb } from './helpers/sign-in.js';

const store = emptyStore();
const audited: Array<{ action: string; outcome?: string; userId?: string; metadata?: Record<string, unknown> | null }> = [];
mock.module('../src/lib/db.js', () => ({ default: memoryDb(store) }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: (typeof audited)[number]) => void audited.push(entry);
  return { audit: { record, recordRead: record }, logAuditAction: record };
});

const { env } = await import('../src/env.js');
const saved = { mfa: env.REQUIRE_MFA, dev: env.AUTH_DEV_LOGIN };
env.AUTH_DEV_LOGIN = true;
const { auth, browser } = await memoryAuth(store);
const { gaveSecondFactor, gaveSecondFactorRecently } = await import('../src/auth/session-rules.js');
afterAll(() => {
  env.REQUIRE_MFA = saved.mfa;
  env.AUTH_DEV_LOGIN = saved.dev;
});

beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  addOfficer(store, 'u1', devEmail('INSPECTOR'));
  audited.length = 0;
  env.REQUIRE_MFA = true;
});

const actions = () => audited.map((entry) => entry.action);
const MINUTE = 60_000;

async function signedIn() {
  const officer = browser();
  expect((await officer.signIn('INSPECTOR')).status).toBe(200);
  return officer;
}
async function enrolled() {
  const officer = await signedIn();
  const setup = await officer.post('/two-factor/enable');
  expect(setup.status).toBe(200);
  const uri = setup.body.totpURI as string;
  expect((await officer.post('/two-factor/verify-totp', { code: await codeFor(uri) })).status).toBe(200);
  return { officer, uri, backupCodes: setup.body.backupCodes as string[] };
}
const seen = async (who: ReturnType<typeof browser>) => (await auth.api.getSession({ headers: who.headers() }))!;
const wrong = async (uri: string) => (await codeFor(uri)).replace(/./g, (digit) => String((Number(digit) + 1) % 10));

describe('setting up a second factor', () => {
  it('works for an account that has no password, and marks the session', async () => {
    const officer = await signedIn();
    expect((await officer.get('/second-factor/status')).body).toEqual({ required: true, enrolled: false, verified: false, fresh: false });
    const setup = await officer.post('/two-factor/enable');
    expect(setup.body.totpURI).toStartWith('otpauth://totp/CrimeNet');
    expect(setup.body.qr).toStartWith('data:image/png;base64,');
    expect(setup.body.backupCodes).toHaveLength(10);
    expect(gaveSecondFactor(...(await seen(officer).then((s) => [s.session, s.user] as const)))).toBeFalse();

    await officer.post('/two-factor/verify-totp', { code: await codeFor(setup.body.totpURI) });
    const { session, user } = await seen(officer);
    expect(gaveSecondFactor(session, user)).toBeTrue();
    expect(gaveSecondFactorRecently(session, user)).toBeTrue();
    expect((await officer.get('/second-factor/status')).body).toEqual({ required: true, enrolled: true, verified: true, fresh: true });
  });

  it('is one sign-in in the audit log, not several', async () => {
    await enrolled();
    expect(actions()).toEqual(['LOGIN', 'MFA_VERIFY']);
  });

  it('keeps the start time of the session, so it cannot be used to stay signed in for ever', async () => {
    const officer = await signedIn();
    const start = new Date(Date.now() - 60 * MINUTE);
    store['session']![0]!['createdAt'] = start;
    const setup = await officer.post('/two-factor/enable');
    await officer.post('/two-factor/verify-totp', { code: await codeFor(setup.body.totpURI) });
    expect(new Date((await seen(officer)).session.createdAt).getTime()).toBe(start.getTime());
  });
});

describe('a new sign-in on an account with a second factor', () => {
  it('is not through until a code is given', async () => {
    const { uri } = await enrolled();
    const second = await signedIn();
    const before = await seen(second);
    expect(gaveSecondFactor(before.session, before.user)).toBeFalse();
    await second.post('/two-factor/verify-totp', { code: await codeFor(uri) });
    const after = await seen(second);
    expect(gaveSecondFactor(after.session, after.user)).toBeTrue();
  });

  it('accepts each backup code once', async () => {
    const { backupCodes } = await enrolled();
    const second = await signedIn();
    expect((await second.post('/two-factor/verify-backup-code', { code: backupCodes[0] })).status).toBe(200);
    const after = await seen(second);
    expect(gaveSecondFactor(after.session, after.user)).toBeTrue();
    const third = await signedIn();
    expect((await third.post('/two-factor/verify-backup-code', { code: backupCodes[0] })).status).toBe(401);
  });

  it('cannot change, read or remove the second factor before the code is given', async () => {
    await enrolled();
    const second = await signedIn();
    for (const path of ['/two-factor/disable', '/two-factor/generate-backup-codes', '/two-factor/get-totp-uri', '/revoke-other-sessions', '/update-user']) {
      const response = await second.post(path, { name: 'Someone' });
      expect([path, response.status]).toEqual([path, 403]);
    }
    expect(store['user']![0]!['twoFactorEnabled']).toBeTrue();
    expect((await second.post('/two-factor/enable')).status).toBe(400);
  });

  it('cannot mark itself as through', async () => {
    env.REQUIRE_MFA = false;
    const officer = await signedIn();
    await officer.post('/update-session', { twoFactorVerifiedAt: new Date().toISOString() });
    expect((await seen(officer)).session.twoFactorVerifiedAt ?? null).toBeNull();
  });
});

describe('wrong codes', () => {
  it('are written down as failures', async () => {
    const { uri } = await enrolled();
    const second = await signedIn();
    audited.length = 0;
    expect((await second.post('/two-factor/verify-totp', { code: await wrong(uri) })).status).toBe(401);
    expect(audited).toMatchObject([{ action: 'MFA_FAILED', outcome: 'DENIED', userId: 'u1' }]);
  });

  it('lock the account for a while after ten, in every session, right code or not', async () => {
    const { uri } = await enrolled();
    const second = await signedIn();
    for (let i = 0; i < 10; i++) expect((await second.post('/two-factor/verify-totp', { code: await wrong(uri) })).status).toBe(401);
    expect((await second.post('/two-factor/verify-totp', { code: await codeFor(uri) })).status).toBe(429);
    const third = await signedIn();
    expect((await third.post('/two-factor/verify-backup-code', { code: 'x' })).status).toBe(429);

    store['twoFactor']![0]!['lockedUntil'] = new Date(Date.now() - 1);
    expect((await third.post('/two-factor/verify-totp', { code: await codeFor(uri) })).status).toBe(200);
    expect(store['twoFactor']![0]!['failedVerificationCount']).toBe(0);
  });

  it('do not add up over time once a right one is given', async () => {
    const { uri } = await enrolled();
    const second = await signedIn();
    for (let i = 0; i < 9; i++) await second.post('/two-factor/verify-totp', { code: await wrong(uri) });
    expect((await second.post('/two-factor/verify-totp', { code: await codeFor(uri) })).status).toBe(200);
    expect((await second.post('/two-factor/verify-totp', { code: await wrong(uri) })).status).toBe(401);
    expect((await second.post('/two-factor/verify-totp', { code: await codeFor(uri) })).status).toBe(200);
  });
});

describe('removing the second factor', () => {
  it('asks for a fresh code, then signs the other sessions out', async () => {
    const { officer, uri } = await enrolled();
    const second = await signedIn();
    await second.post('/two-factor/verify-totp', { code: await codeFor(uri) });
    for (const row of store['session']!) row['twoFactorVerifiedAt'] = new Date(Date.now() - 11 * MINUTE);
    const refused = await officer.post('/two-factor/disable');
    expect([refused.status, refused.body.code]).toEqual([403, 'STEP_UP_REQUIRED']);

    await officer.post('/two-factor/verify-totp', { code: await codeFor(uri) });
    audited.length = 0;
    expect((await officer.post('/two-factor/disable')).status).toBe(200);
    expect(store['session']).toHaveLength(1);
    expect(actions()).toEqual(['USER_UPDATE']);
    const { session, user } = await seen(officer);
    expect(gaveSecondFactor(session, user)).toBeFalse();
  });
});

describe('other ways in', () => {
  it('are closed: they have no screen and would pass by the code', async () => {
    const { officer } = await enrolled();
    for (const path of ['/passkey/verify-authentication', '/passkey/verify-registration', '/two-factor/send-otp', '/two-factor/verify-otp', '/admin/impersonate-user', '/admin/list-user-sessions']) {
      expect([path, (await officer.post(path, { response: {}, code: '000000', userId: 'u1' })).status]).toEqual([path, 403]);
    }
    expect((await officer.get('/passkey/generate-register-options')).status).toBe(403);
    expect((await browser().get('/passkey/generate-authenticate-options')).status).toBe(403);
  });

  it('do not open for a session that has ended', async () => {
    const { officer, uri } = await enrolled();
    store['session']![0]!['updatedAt'] = new Date(Date.now() - 31 * MINUTE);
    expect((await officer.post('/two-factor/verify-totp', { code: await codeFor(uri) })).status).toBe(401);
    expect((await officer.post('/two-factor/generate-backup-codes')).status).toBe(401);
  });
});

describe('sign-in and sign-out in the audit log', () => {
  it('has one entry for each', async () => {
    const officer = await signedIn();
    await officer.post('/sign-out');
    expect(audited).toMatchObject([{ action: 'LOGIN', userId: 'u1' }, { action: 'LOGOUT', userId: 'u1' }]);
    expect(store['session']).toHaveLength(0);
  });

  it('writes down a refused sign-in: suspended, access taken away, sample accounts off', async () => {
    store['user']![0]!['banned'] = true;
    expect((await browser().signIn('INSPECTOR')).status).toBe(403);
    store['user']![0]!['banned'] = false;
    store['invitedUser']![0]!['status'] = 'REVOKED';
    expect((await browser().signIn('INSPECTOR')).status).toBe(403);
    store['invitedUser']![0]!['status'] = 'ACTIVE';
    env.AUTH_DEV_LOGIN = false;
    expect((await browser().signIn('INSPECTOR')).status).toBe(403);
    env.AUTH_DEV_LOGIN = true;
    expect(audited.map((entry) => [entry.action, entry.userId, entry.metadata?.['reason']])).toEqual([
      ['LOGIN_FAILED', 'u1', 'account_suspended'],
      ['LOGIN_FAILED', 'u1', 'access_removed'],
      ['LOGIN_FAILED', 'u1', 'sample_account_off'],
    ]);
    expect(store['session']).toHaveLength(0);
  });
});
