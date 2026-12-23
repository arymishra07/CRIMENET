/** What a person is shown after signing in, and what "This was not me" does. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { devEmail } from '../src/auth/dev-accounts.js';
import { serve } from './helpers/http.js';
import { addOfficer, codeFor, emptyStore, memoryAuth, memoryDb, type Store } from './helpers/sign-in.js';

const store = { ...emptyStore(), auditLog: [] } as Store;
const log = () => store['auditLog']!;
let auditFails = false;
let written = 0;
mock.module('../src/lib/db.js', () => ({ default: memoryDb(store) }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: Record<string, any>) => {
    if (auditFails) throw new Error('no audit');
    log().push({ id: `entry-${++written}`, createdAt: new Date(Date.now()), ipAddress: null, ...entry });
  };
  return { audit: { record, recordRead: record }, logAuditAction: record };
});

const { env } = await import('../src/env.js');
const saved = { mfa: env.REQUIRE_MFA, dev: env.AUTH_DEV_LOGIN, proxy: env.TRUST_PROXY };
env.AUTH_DEV_LOGIN = true;
env.REQUIRE_MFA = false;
const { auth, browser } = await memoryAuth(store);
mock.module('../src/lib/auth.js', () => ({ auth }));
const { meRouter } = await import('../src/routes/me.routes.js');
const server = serve([['/api/me', meRouter]]);
afterAll(() => {
  server.close();
  env.REQUIRE_MFA = saved.mfa;
  env.AUTH_DEV_LOGIN = saved.dev;
  env.TRUST_PROXY = saved.proxy;
});

const MINUTE = 60_000;
beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  addOfficer(store, 'u1', devEmail('INSPECTOR'));
  store['user']![0]!['policeStationId'] = 'ps-1';
  store['invitedUser']![0]!['policeStationId'] = 'ps-1';
  auditFails = false;
  env.TRUST_PROXY = true;
});

type Browser = ReturnType<typeof browser>;
const ask = async (who: Browser, method: string, path: string) => {
  const response = await fetch(`${server.url}/api/me${path}`, { method, headers: { cookie: who.headers().get('cookie')! } });
  return { status: response.status, body: ((await response.json()) as { data?: any }).data };
};
const signedIn = async () => {
  const officer = browser();
  expect((await officer.signIn('INSPECTOR')).status).toBe(200);
  return officer;
};
/** A sign-in that is over, `minutes` ago. */
const earlier = (minutes: number, ipAddress: string | null = '198.51.100.7') =>
  log().push({ id: `earlier-${minutes}`, action: 'LOGIN', userId: 'u1', createdAt: new Date(Date.now() - minutes * MINUTE), ipAddress, metadata: { sessionId: `gone-${minutes}` } });

describe('the last sign-in', () => {
  it('is the one before this one, with its time and address', async () => {
    earlier(300);
    earlier(120, '::ffff:198.51.100.8');
    const officer = await signedIn();
    const { body } = await ask(officer, 'GET', '/last-sign-in');
    expect(body).toEqual({ id: 'earlier-120', at: expect.any(String), address: '198.51.100.8' });
    expect(Date.now() - Date.parse(body.at)).toBeWithin(119 * MINUTE, 121 * MINUTE);
  });

  it('is nothing at the first one', async () => {
    expect((await ask(await signedIn(), 'GET', '/last-sign-in')).body).toBeNull();
  });

  it('is not somebody else\'s', async () => {
    earlier(120);
    log()[0]!['userId'] = 'u2';
    expect((await ask(await signedIn(), 'GET', '/last-sign-in')).body).toBeNull();
  });

  it('is still the one before when setting up the second factor has replaced the session', async () => {
    earlier(120);
    const officer = await signedIn();
    const { body } = await officer.post('/two-factor/enable');
    expect((await officer.post('/two-factor/verify-totp', { code: await codeFor(body.totpURI) })).status).toBe(200);
    expect((await ask(officer, 'GET', '/last-sign-in')).body).toMatchObject({ id: 'earlier-120' });
  });

  it('has no address where the server only sees its own proxy', async () => {
    env.TRUST_PROXY = false;
    earlier(120);
    expect((await ask(await signedIn(), 'GET', '/last-sign-in')).body).toMatchObject({ address: null });
  });

  it('needs a sign-in', async () => {
    expect((await ask(browser(), 'GET', '/last-sign-in')).status).toBe(401);
    expect((await ask(browser(), 'POST', '/not-me')).status).toBe(401);
  });
});

describe('"This was not me"', () => {
  beforeEach(() => {
    store['user']!.push({ id: 'boss', role: 'SUPERVISOR', policeStationId: 'ps-1', banned: false }, { id: 'other', role: 'SUPERVISOR', policeStationId: 'ps-2', banned: false });
  });

  it('ends the other sessions, keeps this one, and tells the station and the audit cell', async () => {
    const other = await signedIn();
    log().at(-1)!['ipAddress'] = '198.51.100.7';
    const officer = await signedIn();
    const { status, body } = await ask(officer, 'POST', '/not-me');
    expect(status).toBe(200);
    expect(body).toEqual({ sessionsEnded: 1 });
    expect((await other.get('/get-session')).body).toBe('null');
    expect((await officer.get('/get-session')).body).toMatchObject({ user: { id: 'u1' } });
    expect(store['securityAlert']).toEqual([
      expect.objectContaining({ userId: 'u1', kind: 'SIGN_IN_NOT_MINE', severity: 'HIGH', evidence: expect.objectContaining({ address: '198.51.100.7', sessionsEnded: 1, notifiedSupervisorId: 'boss' }) }),
    ]);
    expect(log().at(-1)).toMatchObject({ action: 'USER_UPDATE', userId: 'u1', metadata: { change: 'reported a sign-in as not their own', sessionsEnded: 1 } });
  });

  it('names the station head where the station has no supervisor, and never the officer who asked', async () => {
    store['user']!.find(({ id }) => id === 'boss')!['role'] = 'STATION_HEAD';
    earlier(120);
    expect((await ask(await signedIn(), 'POST', '/not-me')).status).toBe(200);
    expect(store['securityAlert']![0]).toMatchObject({ evidence: { notifiedSupervisorId: 'boss' } });
    store['securityAlert']!.length = 0;
    store['user']!.find(({ id }) => id === 'boss')!['policeStationId'] = 'ps-2';
    store['user']!.find(({ id }) => id === 'u1')!['role'] = 'STATION_HEAD';
    expect((await ask(await signedIn(), 'POST', '/not-me')).status).toBe(200);
    expect(store['securityAlert']![0]).toMatchObject({ evidence: { notifiedSupervisorId: null } });
  });

  it('raises one alert, however often it is pressed', async () => {
    earlier(120);
    const officer = await signedIn();
    for (let i = 0; i < 3; i++) expect((await ask(officer, 'POST', '/not-me')).status).toBe(200);
    expect(store['securityAlert']).toHaveLength(1);
  });

  it('does nothing when it cannot be written down', async () => {
    earlier(120);
    await signedIn();
    const officer = await signedIn();
    auditFails = true;
    expect((await ask(officer, 'POST', '/not-me')).status).toBe(500);
    expect(store['session']).toHaveLength(2);
    expect(store['securityAlert']).toHaveLength(0);
  });
});
