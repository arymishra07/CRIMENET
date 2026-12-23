/** Changing the authenticator without a gap, and the sign-in that asks for it. Against the real sign-in configuration. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { devEmail } from '../src/auth/dev-accounts.js';
import { addOfficer, codeFor, emptyStore, memoryAuth, memoryDb } from './helpers/sign-in.js';

const store = emptyStore();
const audited: Array<{ action: string; outcome?: string; userId?: string; metadata?: Record<string, unknown> | null }> = [];
let auditFails = false;
const db = memoryDb(store);
mock.module('../src/lib/db.js', () => ({ default: db }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: (typeof audited)[number]) => {
    if (auditFails) throw new Error('no audit');
    audited.push(entry);
  };
  return { audit: { record, recordRead: record }, logAuditAction: record };
});

const { env } = await import('../src/env.js');
const saved = { mfa: env.REQUIRE_MFA, dev: env.AUTH_DEV_LOGIN };
env.AUTH_DEV_LOGIN = true;
const { auth, browser } = await memoryAuth(store);
const { earlierForStation } = await import('../src/auth/authenticator-age.js');
const { signInStillNeeds } = await import('../src/auth/session-rules.js');
afterAll(() => {
  env.REQUIRE_MFA = saved.mfa;
  env.AUTH_DEV_LOGIN = saved.dev;
});

beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  addOfficer(store, 'u1', devEmail('INSPECTOR'));
  audited.length = 0;
  auditFails = false;
  env.REQUIRE_MFA = true;
});

type Browser = ReturnType<typeof browser>;
const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms);
const factor = () => store['twoFactor']![0]!;
const changes = () => audited.map((entry) => entry.metadata?.['change']).filter(Boolean);
const START = '/second-factor/replace/start';
const CONFIRM = '/second-factor/replace/confirm';
const TOTP = '/two-factor/verify-totp';
const BACKUP = '/two-factor/verify-backup-code';

async function signedIn() {
  const officer = browser();
  expect((await officer.signIn('INSPECTOR')).status).toBe(200);
  return officer;
}
async function enrolled() {
  const officer = await signedIn();
  const setup = await officer.post('/two-factor/enable');
  expect((await officer.post(TOTP, { code: await codeFor(setup.body.totpURI) })).status).toBe(200);
  return { officer, uri: setup.body.totpURI as string, backupCodes: setup.body.backupCodes as string[] };
}
const wrong = async (...uris: string[]) => {
  const right = await Promise.all(uris.map(codeFor));
  // Not the code of any of them, in this half minute.
  return ['000001', '000002', '000003', '000004'].find((code) => !right.includes(code))!;
};
const started = async (who: Browser) => {
  const answer = await who.post(START);
  expect(answer.status).toBe(200);
  return answer.body as { changeId: string; totpURI: string; qr: string };
};
const confirm = async (who: Browser, change: { changeId: string; totpURI: string }) =>
  who.post(CONFIRM, { changeId: change.changeId, code: await codeFor(change.totpURI) });
const needs = async (who: Browser) => {
  const current = (await auth.api.getSession({ headers: who.headers() }))!;
  return signInStillNeeds(current.session, current.user)?.error ?? null;
};
/** A new sign-in with its code, as on the next morning. */
async function signedInWith(uri: string) {
  const officer = await signedIn();
  expect((await officer.post(TOTP, { code: await codeFor(uri) })).status).toBe(200);
  return officer;
}

describe('the age of the authenticator', () => {
  it('starts when its owner confirms it, and is in the audit log', async () => {
    const { officer } = await enrolled();
    expect(Date.now() - factor()['setUpAt'].getTime()).toBeLessThan(10_000);
    expect(audited.at(-1)).toMatchObject({ action: 'MFA_VERIFY', metadata: { change: 'authenticator set up' } });
    const { body } = await officer.get('/second-factor/authenticator');
    expect(body).toEqual({ setUpAt: factor()['setUpAt'].toISOString(), setUpBefore: null, dueAt: expect.any(String), state: 'ok', mustReplace: false });
  });

  it('is due earlier the first time, by the turn of the station, and after a full term from then on', async () => {
    for (const row of [...store['user']!, ...store['invitedUser']!]) row['policeStationId'] = 'station-3';
    const turn = earlierForStation('station-3', env.SECOND_FACTOR_MAX_DAYS);
    expect(turn).toBeGreaterThan(0);
    const { officer } = await enrolled();
    expect(factor()['dueEarlierByDays']).toBe(turn);
    expect((await confirm(officer, await started(officer))).status).toBe(200);
    expect(factor()['dueEarlierByDays']).toBe(0);
  });

  it('is not made up later for one that was there before the update', async () => {
    const { uri } = await enrolled();
    Object.assign(factor(), { setUpAt: null, countedFrom: ago(DAY) });
    const officer = await signedInWith(uri);
    expect(factor()['setUpAt']).toBeNull();
    expect(await needs(officer)).toBeNull();
    expect((await officer.get('/second-factor/authenticator')).body).toMatchObject({ setUpAt: null, state: 'ok' });
  });

  it('is told only to someone who has given a code', async () => {
    await enrolled();
    expect((await (await signedIn()).get('/second-factor/authenticator')).status).toBe(403);
    expect((await browser().get('/second-factor/authenticator')).status).toBe(401);
  });
});

describe('changing the authenticator', () => {
  it('keeps the old one until the new one is confirmed, then ends the old one and every other session at once', async () => {
    const { officer, uri, backupCodes } = await enrolled();
    const other = await signedInWith(uri);
    const change = await started(officer);
    expect(change.totpURI).not.toBe(uri);
    expect(change.qr).toStartWith('data:image/png;base64,');
    expect(JSON.stringify(change)).not.toContain('backupCodes');
    expect((await other.post(TOTP, { code: await codeFor(uri) })).status).toBe(200);
    audited.length = 0;

    const done = await confirm(officer, change);
    expect(done.status).toBe(200);
    expect(done.body.backupCodes).toHaveLength(10);
    expect(store['session']).toHaveLength(1);
    expect(await needs(officer)).toBeNull();
    expect(await auth.api.getSession({ headers: other.headers() })).toBeNull();
    expect(audited).toMatchObject([{ action: 'USER_UPDATE', userId: 'u1', metadata: { change: 'authenticator replaced' } }]);
    expect(factor()).toMatchObject({ pendingId: null, pendingSecret: null, pendingAt: null, replaceDemandedAt: null });

    const next = await signedIn();
    expect((await next.post(TOTP, { code: await codeFor(uri) })).status).toBe(401);
    expect((await next.post(BACKUP, { code: backupCodes[0] })).status).toBe(401);
    expect((await next.post(BACKUP, { code: done.body.backupCodes[0] })).status).toBe(200);
    expect((await next.post(TOTP, { code: await codeFor(change.totpURI) })).status).toBe(200);
  });

  it('gives the new entry another name, so that an app does not write over the old one', async () => {
    const { officer, uri } = await enrolled();
    const name = (address: string) => decodeURIComponent(new URL(address).pathname);
    expect(name((await started(officer)).totpURI)).not.toBe(name(uri));
  });

  it('writes no secret and no code into the audit log, and stores the new secret encrypted', async () => {
    const { officer } = await enrolled();
    const change = await started(officer);
    const secret = new URL(change.totpURI).searchParams.get('secret')!;
    expect(JSON.stringify(factor())).not.toContain(secret);
    expect(factor()['pendingSecret']).not.toBe(factor()['secret']);
    const code = await codeFor(change.totpURI);
    const { body } = await officer.post(CONFIRM, { changeId: change.changeId, code });
    for (const hidden of [secret, code, change.changeId, ...body.backupCodes]) expect(JSON.stringify(audited)).not.toContain(hidden);
  });

  it('asks for a fresh code of the old one first', async () => {
    const { officer, uri } = await enrolled();
    store['session']![0]!['twoFactorVerifiedAt'] = ago(11 * 60_000);
    const refused = await officer.post(START);
    expect([refused.status, refused.body.code]).toEqual([403, 'STEP_UP_REQUIRED']);
    expect((await officer.post(TOTP, { code: await wrong(uri) })).status).toBe(401);
    expect((await officer.post(START)).status).toBe(403);
    expect(factor()['pendingSecret'] ?? null).toBeNull();
    await officer.post(TOTP, { code: await codeFor(uri) });
    await started(officer);
  });

  it('is closed to a session that has not given its code, has ended, or does not exist', async () => {
    const { officer } = await enrolled();
    const change = await started(officer);
    const second = await signedIn();
    expect((await second.post(START)).status).toBe(403);
    expect((await confirm(second, change)).status).toBe(403);
    expect((await browser().post(START)).status).toBe(401);
    expect((await confirm(browser(), change)).status).toBe(401);
    for (const row of store['session']!) row['updatedAt'] = ago(31 * 60_000);
    expect((await confirm(officer, change)).status).toBe(401);
  });

  it('changes nothing when it is broken off', async () => {
    const { officer, uri, backupCodes } = await enrolled();
    const before = { ...factor() };
    const change = await started(officer);
    expect(factor()).toMatchObject({ secret: before['secret'], backupCodes: before['backupCodes'], setUpAt: before['setUpAt'] });
    const next = await signedInWith(uri);
    expect((await next.post(BACKUP, { code: backupCodes[0] })).status).toBe(200);
    // Left open and found later.
    factor()['pendingAt'] = ago(10 * 60_000 + 1);
    const late = await confirm(officer, change);
    expect([late.status, late.body.code]).toEqual([409, 'CHANGE_CLOSED']);
    expect(factor()['secret']).toBe(before['secret']);
  });

  it('still works when a backup code is used in the middle of it', async () => {
    const { officer, backupCodes } = await enrolled();
    const change = await started(officer);
    expect((await officer.post(BACKUP, { code: backupCodes[3] })).status).toBe(200);
    const done = await confirm(officer, change);
    expect(done.status).toBe(200);
    expect((await officer.post(BACKUP, { code: backupCodes[4] })).status).toBe(401);
  });

  it('works for someone who has only a backup code left', async () => {
    const { backupCodes } = await enrolled();
    const officer = await signedIn();
    await officer.post(BACKUP, { code: backupCodes[0] });
    expect((await confirm(officer, await started(officer))).status).toBe(200);
  });

  it('does not take the code of the old one for the new one', async () => {
    const { officer, uri } = await enrolled();
    const change = await started(officer);
    const old = await codeFor(uri);
    if (old === (await codeFor(change.totpURI))) return;
    audited.length = 0;
    expect((await officer.post(CONFIRM, { changeId: change.changeId, code: old })).status).toBe(401);
    expect(audited).toMatchObject([{ action: 'MFA_FAILED', outcome: 'DENIED', userId: 'u1', metadata: { method: 'new authenticator app' } }]);
  });

  it('counts wrong codes of the old and the new one together, and locks after ten', async () => {
    const { officer, uri } = await enrolled();
    const change = await started(officer);
    const bad = await wrong(uri, change.totpURI);
    for (let i = 0; i < 5; i++) expect((await officer.post(TOTP, { code: bad })).status).toBe(401);
    for (let i = 0; i < 5; i++) expect((await officer.post(CONFIRM, { changeId: change.changeId, code: bad })).status).toBe(401);
    expect((await confirm(officer, change)).status).toBe(429);
    expect((await officer.post(TOTP, { code: await codeFor(uri) })).status).toBe(429);
    factor()['lockedUntil'] = ago(1);
    expect((await confirm(officer, change)).status).toBe(200);
    expect(factor()).toMatchObject({ failedVerificationCount: 0, lockedUntil: null });
  });

  it('changes nothing when it cannot be written down', async () => {
    const { officer, uri } = await enrolled();
    const other = await signedInWith(uri);
    const change = await started(officer);
    auditFails = true;
    expect((await confirm(officer, change)).status).toBe(500);
    auditFails = false;
    expect((await other.post(TOTP, { code: await codeFor(uri) })).status).toBe(200);
    expect(store['session']).toHaveLength(2);
  });

  it('has nothing to change where there is no second factor', async () => {
    env.REQUIRE_MFA = false;
    const officer = await signedIn();
    expect((await officer.post(START)).status).toBe(400);
    expect((await officer.post(CONFIRM, { changeId: 'x', code: '000000' })).status).toBe(409);
    expect((await officer.get('/second-factor/authenticator')).body).toBe('null');
    expect(await needs(officer)).toBeNull();
    expect(store['twoFactor']).toEqual([]);
  });
});

describe('two changes at the same time', () => {
  it('only the one started last can be finished', async () => {
    const { officer, uri } = await enrolled();
    const second = await signedInWith(uri);
    const first = await started(officer);
    const last = await started(second);
    expect((await confirm(officer, first)).status).toBe(409);
    expect((await confirm(second, last)).status).toBe(200);
    expect(await auth.api.getSession({ headers: officer.headers() })).toBeNull();
  });

  it('one change confirmed twice together is done once', async () => {
    const { officer } = await enrolled();
    const change = await started(officer);
    audited.length = 0;
    const answers = await Promise.all([confirm(officer, change), confirm(officer, change)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(changes()).toEqual(['authenticator replaced']);
    // The codes that were shown are the ones that work.
    const shown = answers.find((answer) => answer.status === 200)!.body.backupCodes;
    expect((await officer.post(BACKUP, { code: shown[0] })).status).toBe(200);
  });

  it('is undone when the account is signed out at the last moment', async () => {
    const { officer, uri } = await enrolled();
    const change = await started(officer);
    const secret = factor()['secret'];
    const update = db['twoFactor'].updateMany;
    db['twoFactor'].updateMany = async (args: unknown) => {
      store['session'] = [];
      return update(args);
    };
    const answer = await confirm(officer, change);
    db['twoFactor'].updateMany = update;
    expect(answer.status).toBe(401);
    expect(factor()['secret']).toBe(secret);
    await signedInWith(uri);
  });
});

describe('an authenticator that has to be replaced', () => {
  const overdue = () => Object.assign(factor(), { setUpAt: ago(env.SECOND_FACTOR_MAX_DAYS * DAY) });

  it('lets the next sign-in do that and nothing else, then everything', async () => {
    const { uri } = await enrolled();
    overdue();
    audited.length = 0;
    const officer = await signedInWith(uri);
    expect(audited.at(-1)).toMatchObject({ action: 'MFA_VERIFY', metadata: { change: 'authenticator has to be replaced', because: 'overdue' } });
    expect(await needs(officer)).toBe('NEW_AUTHENTICATOR_REQUIRED');
    for (const path of ['/two-factor/disable', '/two-factor/generate-backup-codes', '/revoke-other-sessions', '/update-user']) {
      const refused = await officer.post(path, { name: 'Someone' });
      expect([path, refused.status, refused.body.code]).toEqual([path, 403, 'NEW_AUTHENTICATOR_REQUIRED']);
    }
    expect((await officer.post('/two-factor/enable')).status).toBe(400);
    expect((await officer.get('/second-factor/authenticator')).body).toMatchObject({ state: 'overdue', mustReplace: true });
    // Another right code is not a way round it.
    await officer.post(TOTP, { code: await codeFor(uri) });
    expect(await needs(officer)).toBe('NEW_AUTHENTICATOR_REQUIRED');

    expect((await confirm(officer, await started(officer))).status).toBe(200);
    expect(await needs(officer)).toBeNull();
    expect((await officer.get('/second-factor/authenticator')).body).toMatchObject({ state: 'ok', mustReplace: false });
  });

  it('can be replaced after signing in with a backup code', async () => {
    const { backupCodes } = await enrolled();
    overdue();
    const officer = await signedIn();
    expect((await officer.post(BACKUP, { code: backupCodes[0] })).status).toBe(200);
    expect(await needs(officer)).toBe('NEW_AUTHENTICATOR_REQUIRED');
    expect((await confirm(officer, await started(officer))).status).toBe(200);
  });

  it('does not cut off work that has begun, also not when a fresh code is given', async () => {
    const { officer, uri } = await enrolled();
    overdue();
    expect(await needs(officer)).toBeNull();
    await officer.post(TOTP, { code: await codeFor(uri) });
    expect(await needs(officer)).toBeNull();
    expect((await officer.get('/second-factor/authenticator')).body).toMatchObject({ state: 'overdue', mustReplace: false });
  });

  it('is asked for at the next sign-in when somebody has demanded it, however new it is', async () => {
    const { officer, uri } = await enrolled();
    factor()['replaceDemandedAt'] = new Date();
    expect(await needs(officer)).toBeNull();
    const next = await signedInWith(uri);
    expect(await needs(next)).toBe('NEW_AUTHENTICATOR_REQUIRED');
    expect(audited.at(-1)!.metadata).toMatchObject({ because: 'demanded' });
  });

  it('cannot be removed to get out of it, also where the second factor is a free choice', async () => {
    const { officer } = await enrolled();
    env.REQUIRE_MFA = false;
    overdue();
    expect((await officer.post('/two-factor/disable')).body.code).toBe('NEW_AUTHENTICATOR_REQUIRED');
    expect(store['user']![0]!['twoFactorEnabled']).toBeTrue();
  });

  it('is not cleared by the browser', async () => {
    const { uri } = await enrolled();
    overdue();
    const officer = await signedInWith(uri);
    await officer.post('/update-session', { mustReplaceAuthenticator: false });
    expect(await needs(officer)).toBe('NEW_AUTHENTICATOR_REQUIRED');
  });
});
