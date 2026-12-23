/** No way in without a solved task, each task once, and limits by address, by browser and by account. */
import { afterAll, beforeEach, describe, expect, it, mock, setSystemTime } from 'bun:test';
import { devEmail } from '../src/auth/dev-accounts.js';
import { CHECK_HEADER, solve } from '../scripts/browser-check.js';
import { addOfficer, codeFor, emptyStore, memoryAuth, memoryDb } from './helpers/sign-in.js';

const store = emptyStore();
const audited: Array<{ action: string; userId?: string; metadata?: Record<string, unknown> | null }> = [];
mock.module('../src/lib/db.js', () => ({ default: memoryDb(store) }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: (typeof audited)[number]) => void audited.push(entry);
  return { audit: { record, recordRead: record }, logAuditAction: record };
});

const { env } = await import('../src/env.js');
const saved = { mfa: env.REQUIRE_MFA, dev: env.AUTH_DEV_LOGIN };
env.AUTH_DEV_LOGIN = true;
env.REQUIRE_MFA = true;
const { auth, browser } = await memoryAuth(store);
afterAll(() => {
  env.REQUIRE_MFA = saved.mfa;
  env.AUTH_DEV_LOGIN = saved.dev;
});

/** Safely inside a quarter of an hour, so that a count does not start again in the middle of a test. */
const T0 = new Date('2026-12-23T10:01:00Z');
beforeEach(() => {
  setSystemTime(T0);
  for (const rows of Object.values(store)) rows.length = 0;
  addOfficer(store, 'u1', devEmail('INSPECTOR'));
  audited.length = 0;
});
afterAll(() => void setSystemTime());
const later = (minutes: number) => setSystemTime(new Date(T0.getTime() + minutes * 60_000));

const START = '/sign-in/social';
const GOOGLE = { provider: 'google', callbackURL: '/home', errorCallbackURL: '/login' };
const TOTP = '/two-factor/verify-totp';
const BACKUP = '/two-factor/verify-backup-code';
type Browser = ReturnType<typeof browser>;
const solved = async (who: Browser, purpose: string) => ({ [CHECK_HEADER]: solve(await who.task(purpose)) });

async function enrolled(address?: string) {
  const officer = browser(address);
  expect((await officer.signIn('INSPECTOR')).status).toBe(200);
  const setup = await officer.post('/two-factor/enable');
  expect((await officer.post(TOTP, { code: await codeFor(setup.body.totpURI) })).status).toBe(200);
  return { officer, uri: setup.body.totpURI as string, backupCodes: setup.body.backupCodes as string[] };
}
const wrong = async (uri: string) => (await codeFor(uri)).replace(/./g, (digit) => String((Number(digit) + 1) % 10));

describe('without a solved task', () => {
  it('no sign-in starts, not with Google, not with a sample account', async () => {
    for (const [path, body] of [[START, GOOGLE], ['/dev/sign-in', { role: 'INSPECTOR' }]] as const) {
      const answer = await browser().send('POST', path, body);
      expect(answer).toMatchObject({ status: 428, body: { code: 'BROWSER_CHECK_NEEDED' } });
    }
    expect(store['session']).toHaveLength(0);
    expect(store['verification']).toHaveLength(0);
  });

  it('no code and no backup code is looked at or counted', async () => {
    const { officer, uri, backupCodes } = await enrolled();
    for (const [path, code] of [[TOTP, await codeFor(uri)], [BACKUP, backupCodes[0]], ['/second-factor/replace/confirm', '000000']] as const) {
      const answer = await officer.send('POST', path, { code, changeId: 'x' });
      expect(answer).toMatchObject({ status: 428, body: { code: 'BROWSER_CHECK_NEEDED' } });
    }
    expect(store['twoFactor']![0]!['failedVerificationCount']).toBe(0);
  });

  it('nothing else under /api/auth lets someone in: every route that answers without a sign-in is on this list', async () => {
    const answers: Record<string, number> = {};
    for (const endpoint of Object.values(auth.api) as Array<{ path?: string; options?: { method?: string | string[] } }>) {
      if (!endpoint.path) continue;
      for (const method of [endpoint.options?.method ?? 'GET'].flat()) {
        const path = endpoint.path.replace(/:\w+/g, 'google');
        const answer = await browser().send(method, path, method === 'GET' ? undefined : {});
        if (answer.status !== 401 && answer.status !== 403) answers[`${method} ${endpoint.path}`] = answer.status;
      }
    }
    expect(Object.keys(answers).length).toBeGreaterThan(5);
    expect(answers).toEqual({
      // Reading, and signing out
      'GET /get-session': 200, 'POST /get-session': 405, 'GET /sign-in-methods': 200, 'POST /sign-out': 200, 'GET /ok': 200, 'GET /error': 200,
      'GET /dev/accounts': 200,
      // Coming back from Google: needs the state that only a started sign-in has
      'GET /callback/:id': 302, 'POST /callback/:id': 302,
      // Asking for a task (here without saying what for), and the ways in. There are no passwords here; that one is refused with a task too.
      'POST /browser-check': 400, 'POST /sign-in/social': 428, 'POST /dev/sign-in': 428, 'POST /sign-in/email': 428,
    });
  });
});

describe('a solved task', () => {
  it('starts one sign-in', async () => {
    const officer = browser();
    const check = await solved(officer, 'sign-in');
    const first = await officer.send('POST', START, GOOGLE, check);
    expect(first.status).toBe(200);
    expect(first.body.url).toStartWith('https://accounts.google.com/');
    expect(await officer.send('POST', START, GOOGLE, check)).toMatchObject({ status: 428, body: { code: 'BROWSER_CHECK_NEEDED' } });
  });

  it('counts once when it is sent twice at the same moment', async () => {
    const officer = browser();
    const check = await solved(officer, 'sample-sign-in');
    const both = await Promise.all([1, 2, 3].map(() => officer.send('POST', '/dev/sign-in', { role: 'INSPECTOR' }, check)));
    expect(both.map(({ status }) => status).sort()).toEqual([200, 428, 428]);
    expect(store['session']).toHaveLength(1);
  });

  it('is refused for another way in, after five minutes, and when it was changed', async () => {
    const officer = browser();
    expect((await officer.send('POST', START, GOOGLE, await solved(officer, 'code'))).status).toBe(428);
    const check = await solved(officer, 'sign-in');
    later(6);
    expect((await officer.send('POST', START, GOOGLE, check)).status).toBe(428);
    const made = await officer.task('sign-in');
    expect((await officer.send('POST', START, GOOGLE, { [CHECK_HEADER]: solve({ ...made, task: made.task.replace('.10.', '.01.') }) })).status).toBe(428);
  });

  it('is given for the known purposes only', async () => {
    expect((await browser().send('POST', '/browser-check', { purpose: 'anything' })).status).toBe(400);
    for (const purpose of ['sign-in', 'sample-sign-in', 'code', 'backup-code']) {
      expect((await browser().send('POST', '/browser-check', { purpose })).body).toEqual({ task: expect.any(String), bits: 10, parts: 8 });
    }
  });

  it('is gone from the table once it can no longer be used', async () => {
    await browser().signIn('INSPECTOR');
    expect(store['usedBrowserCheck']).toHaveLength(1);
    later(20);
    await browser().signIn('INSPECTOR');
    expect(store['usedBrowserCheck']).toHaveLength(1);
    expect(store['signInCount']).toHaveLength(1);
  });
});

/** Puts a count where many tries would have put it. */
const countIs = (count: number) => {
  for (const row of store['signInCount']!) row['count'] = count;
};

describe('many tries from one address', () => {
  const start = (who: Browser) => who.post(START, GOOGLE);

  it('make the task harder, and it stays within a limit', async () => {
    const stranger = browser('198.51.100.7');
    await start(stranger);
    const bitsAfter = async (count: number) => {
      countIs(count);
      return (await stranger.task('sign-in')).bits;
    };
    expect(await bitsAfter(74)).toBe(10);
    expect(await bitsAfter(75)).toBe(11);
    expect(await bitsAfter(150)).toBe(12);
    expect(await bitsAfter(299)).toBe(12);
    expect((await browser('198.51.100.8').task('sign-in')).bits).toBe(10);
  });

  it('do not let easy tasks be collected first', async () => {
    const stranger = browser('198.51.100.7');
    const check = await solved(stranger, 'sign-in');
    await start(stranger);
    countIs(150);
    expect(await stranger.send('POST', START, GOOGLE, check)).toMatchObject({ status: 428, body: { code: 'BROWSER_CHECK_NEEDED' } });
    expect((await start(stranger)).status).toBe(200);
  });

  it('end at a limit, with the time to wait, for that address only', async () => {
    const stranger = browser('198.51.100.7');
    const ready = await solved(stranger, 'sign-in');
    await start(stranger);
    countIs(300);
    const early = await stranger.send('POST', '/browser-check', { purpose: 'sign-in' });
    expect(early).toMatchObject({ status: 429, body: { code: 'TOO_MANY_TRIES', retryAfterSeconds: 14 * 60 } });
    expect(early.body.message).toBe('Too many tries from this network. Try again in 14 minutes.');
    expect(early.headers.get('retry-after')).toBe('840');
    expect((await stranger.send('POST', START, GOOGLE, ready)).status).toBe(429);
    expect((await start(browser('198.51.100.8'))).status).toBe(200);
    later(15);
    expect((await start(stranger)).status).toBe(200);
  });

  it('are written down once, not for every try', async () => {
    const stranger = browser('198.51.100.7');
    const ready = await Promise.all([1, 2, 3].map(() => solved(stranger, 'sign-in')));
    await start(stranger);
    countIs(300);
    for (const check of ready) expect((await stranger.send('POST', START, GOOGLE, check)).status).toBe(429);
    expect(audited).toEqual([expect.objectContaining({ action: 'LOGIN_FAILED', metadata: { reason: 'too_many_tries' } })]);
  });

  it('keep no address and no account name in the table', async () => {
    await start(browser('198.51.100.7'));
    expect(store['signInCount']).toHaveLength(1);
    expect(JSON.stringify([store['signInCount'], store['usedBrowserCheck']])).not.toContain('198.51');
  });

  it('do not keep out an officer on the same network whose browser has given a right code before', async () => {
    const { officer } = await enrolled('203.0.113.5');
    await officer.post('/sign-out');
    const stranger = browser('203.0.113.5');
    await start(stranger);
    await stranger.signIn('INSPECTOR');
    countIs(300);
    expect((await start(stranger)).status).not.toBe(200);
    expect((await start(officer)).status).toBe(200);
    expect((await officer.signIn('INSPECTOR')).status).toBe(200);
  });
});

describe('wrong codes against one account', () => {
  it('make the next task harder, and end after ten with the time to wait', async () => {
    const { officer, uri } = await enrolled();
    const bits: number[] = [];
    for (let i = 0; i < 10; i++) {
      bits.push((await officer.task('code')).bits);
      expect((await officer.post(TOTP, { code: await wrong(uri) })).status).toBe(401);
    }
    expect(bits).toEqual([10, 10, 10, 11, 11, 11, 12, 12, 12, 12]);
    const eleventh = await officer.post(TOTP, { code: await codeFor(uri) });
    expect(eleventh).toMatchObject({ status: 429, body: { code: 'MFA_LOCKED', message: 'Too many wrong codes. Try again in 15 minutes.', retryAfterSeconds: 900 } });
    later(10);
    // Told before the browser does any work.
    expect(await officer.send('POST', '/browser-check', { purpose: 'code' })).toMatchObject({ status: 429, body: { code: 'MFA_LOCKED', retryAfterSeconds: 300 } });
    later(16);
    expect((await officer.post(TOTP, { code: await codeFor(uri) })).status).toBe(200);
  });

  it('cannot be given by someone who has not signed in as that account', async () => {
    await enrolled();
    const stranger = browser('198.51.100.7');
    for (let i = 0; i < 12; i++) expect((await stranger.post(TOTP, { code: '000000' })).status).toBe(401);
    expect(store['twoFactor']![0]).toMatchObject({ failedVerificationCount: 0 });
  });
});

describe('what the answers give away', () => {
  it('is nothing about which accounts exist', async () => {
    const known = devEmail('INSPECTOR');
    const unknown = 'nobody@example.test';
    for (const [path, more] of [['/sign-in/email', { password: 'x'.repeat(12) }], ['/sign-up/email', { password: 'x'.repeat(12), name: 'x' }], ['/request-password-reset', {}], ['/send-verification-email', {}]] as const) {
      const [one, other] = await Promise.all([known, unknown].map(async (email) => {
        const { status, body } = await browser().send('POST', path, { email, ...more });
        return { status, body };
      }));
      expect(one).toEqual(other!);
      expect(one!.status).toBeOneOf([401, 428]);
    }
  });
});

it('lets a whole station sign in at the change of shift, where the library alone stops the fourth within ten seconds', async () => {
  const { auth: real } = await import('../src/lib/auth.js');
  const station = await memoryAuth(store, { rateLimit: { ...real.options.rateLimit, enabled: true } });
  for (let i = 0; i < 12; i++) expect((await station.browser('203.0.113.77').signIn('INSPECTOR')).status).toBe(200);
  for (let i = 0; i < 12; i++) expect((await station.browser('203.0.113.77').post('/sign-in/social', { provider: 'google', callbackURL: '/home' })).status).toBe(200);
});
