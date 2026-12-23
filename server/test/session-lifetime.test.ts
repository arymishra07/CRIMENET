/** A session ends after the idle time and, however busy it is, after the maximum time. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { Router } from 'express';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { devLogin } from '../src/auth/dev-login.plugin.js';
import { devEmail } from '../src/auth/dev-accounts.js';
import { serve } from './helpers/http.js';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const real = await import('../src/lib/auth.js');
const sessionSettings = real.auth.options.session;

let current: Record<string, unknown> = {};
let account: Record<string, unknown> = {};
const touched: string[] = [];
const ended: string[] = [];
const audited: Array<{ action: string; metadata?: Record<string, unknown> | null }> = [];
mock.module('../src/lib/auth.js', () => ({
  auth: { api: { getSession: async () => ({ user: { ...account }, session: { id: 's1', ...current } }) } },
}));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: (typeof audited)[number]) => void audited.push(entry);
  return { audit: { record, recordRead: record }, logAuditAction: record };
});
mock.module('../src/lib/db.js', () => ({
  default: {
    session: {
      updateMany: async ({ where }: { where: { id: string } }) => void touched.push(where.id),
      deleteMany: async ({ where }: { where: { id: string } }) => {
        ended.push(where.id);
        return { count: 1 };
      },
    },
  },
}));

const { requireAuth } = await import('../src/middleware/require-auth.middleware.js');
const router = Router();
const { meRouter } = await import('../src/routes/me.routes.js');
const { userLimiter } = await import('../src/middleware/perimeter.middleware.js');
const { env } = await import('../src/env.js');
const requireMfa = env.REQUIRE_MFA;
router.get('/', requireAuth, (_req, res) => void res.json({ ok: true }));
// As in the application: routers under one prefix, each asking who is signed in.
const before = [1, 2, 3].map((): [string, Router] => ['/probe', Router().use(requireAuth)]);
const server = serve([...before, ['/probe', router], ['/api/me', meRouter]]);
afterAll(() => {
  env.REQUIRE_MFA = requireMfa;
  server.close();
});

const ago = (ms: number) => new Date(Date.now() - ms);
const call = () => fetch(`${server.url}/probe`);
beforeEach(() => {
  touched.length = 0;
  ended.length = 0;
  audited.length = 0;
  env.REQUIRE_MFA = true;
  account = { id: 'u1', role: 'INSPECTOR', email: 'officer@example.test', twoFactorEnabled: true };
});

describe('session lifetime', () => {
  it('is not renewed by the sign-in library, which would hide the idle time and have no end', async () => {
    const user = { id: 'u1', email: devEmail('INSPECTOR'), name: 'Sample inspector', emailVerified: true, createdAt: new Date(), updatedAt: new Date() };
    const store: Record<string, any[]> = { user: [user], session: [], account: [], verification: [] };
    const auth = betterAuth({
      baseURL: 'http://localhost:3000',
      secret: 'x'.repeat(32),
      database: memoryAdapter(store),
      session: sessionSettings,
      plugins: [devLogin()],
    });
    const signedIn = await auth.handler(
      new Request('http://localhost:3000/api/auth/dev/sign-in', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ role: 'INSPECTOR' }),
      }),
    );
    const cookie = signedIn.headers.get('set-cookie')!.split(';')[0]!;

    // Forty minutes later, with nothing done in between.
    const row = store['session']![0];
    const expiresAt = new Date(row.expiresAt.getTime() - 40 * MINUTE);
    Object.assign(row, { createdAt: ago(40 * MINUTE), updatedAt: ago(40 * MINUTE), expiresAt });
    const seen = await auth.api.getSession({ headers: new Headers({ cookie }) });

    expect(Date.now() - new Date(seen!.session.updatedAt).getTime()).toBeGreaterThanOrEqual(40 * MINUTE);
    expect(new Date(seen!.session.expiresAt).getTime()).toBe(expiresAt.getTime());
  });

  it('refuses and ends a session that has been idle too long', async () => {
    current = { createdAt: ago(HOUR), updatedAt: ago(31 * MINUTE) };
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'SESSION_IDLE_TIMEOUT' });
    expect(ended).toEqual(['s1']);
    expect(touched).toEqual([]);
  });

  it('refuses and ends a session past its maximum age, however recently it was used', async () => {
    current = { createdAt: ago(13 * HOUR), updatedAt: ago(0) };
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'SESSION_EXPIRED' });
    expect(ended).toEqual(['s1']);
  });

  it('writes down that it ended a session, and why', async () => {
    current = { createdAt: ago(HOUR), updatedAt: ago(31 * MINUTE) };
    await call();
    expect(audited).toMatchObject([{ action: 'LOGOUT', metadata: { reason: 'SESSION_IDLE_TIMEOUT' } }]);
  });

  it('refuses a session with no start time', async () => {
    current = { updatedAt: ago(0) };
    expect((await call()).status).toBe(401);
  });

  it('does not count a request as activity: open pages ask again and again on their own', async () => {
    current = { createdAt: ago(HOUR), updatedAt: ago(5 * MINUTE), twoFactorVerifiedAt: ago(HOUR) };
    expect((await call()).status).toBe(200);
    expect(touched).toEqual([]);
    expect(ended).toEqual([]);
  });

  it('counts what the officer does, which the browser reports', async () => {
    current = { createdAt: ago(HOUR), updatedAt: ago(5 * MINUTE), twoFactorVerifiedAt: ago(HOUR) };
    expect((await fetch(`${server.url}/api/me/activity`, { method: 'POST' })).status).toBe(204);
    expect(touched).toEqual(['s1']);
  });

  it('cannot be brought back by a late report of activity', async () => {
    current = { createdAt: ago(HOUR), updatedAt: ago(31 * MINUTE), twoFactorVerifiedAt: ago(HOUR) };
    expect((await fetch(`${server.url}/api/me/activity`, { method: 'POST' })).status).toBe(401);
    expect(touched).toEqual([]);
  });
});

describe('the request limit of one officer', () => {
  it('takes one request for one question, however many routers ask who is signed in', async () => {
    current = { createdAt: ago(HOUR), updatedAt: ago(0), twoFactorVerifiedAt: ago(HOUR) };
    account['id'] = 'officer-counted-once';
    expect((await call()).status).toBe(200);
    expect((await userLimiter.get('officer-counted-once'))?.consumedPoints).toBe(1);
    await call();
    expect((await userLimiter.get('officer-counted-once'))?.consumedPoints).toBe(2);
  });
});

describe('second factor on every request', () => {
  const recent = () => ({ createdAt: ago(HOUR), updatedAt: ago(0) });

  it('refuses an account that has never set it up', async () => {
    account['twoFactorEnabled'] = false;
    current = { ...recent(), twoFactorVerifiedAt: ago(0) };
    const res = await call();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'MFA_REQUIRED' });
  });

  it('refuses a session in which no code was given, and lets one through in which it was', async () => {
    current = recent();
    expect((await call()).status).toBe(403);
    current = { ...recent(), twoFactorVerifiedAt: ago(HOUR) };
    expect((await call()).status).toBe(200);
  });

  it('is not asked for where the setting is off and the account has none', async () => {
    env.REQUIRE_MFA = false;
    account['twoFactorEnabled'] = false;
    current = recent();
    expect((await call()).status).toBe(200);
  });

  it('is still asked for with the setting off if the account has set it up', async () => {
    env.REQUIRE_MFA = false;
    current = recent();
    expect((await call()).status).toBe(403);
  });
});

describe('accounts that may not come in', () => {
  const good = () => ({ createdAt: ago(HOUR), updatedAt: ago(0), twoFactorVerifiedAt: ago(0) });

  it('ends the session of a suspended account', async () => {
    account['banned'] = true;
    current = good();
    expect((await call()).status).toBe(401);
    expect(ended).toEqual(['s1']);
  });

  it('ends a sample account\'s session where sample accounts are off', async () => {
    account['email'] = devEmail('ADMIN');
    current = good();
    expect((await call()).status).toBe(401);
    expect(ended).toEqual(['s1']);
  });
});
