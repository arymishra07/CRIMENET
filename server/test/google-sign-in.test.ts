/** What Google sends back, through the real callback: who gets in, who does not, and what is written down. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { addOfficer, emptyStore, memoryAuth, memoryDb } from './helpers/sign-in.js';

const store = emptyStore();
const audited: Array<{ action: string; userId?: string; metadata?: Record<string, unknown> | null }> = [];
mock.module('../src/lib/db.js', () => ({ default: memoryDb(store) }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: (typeof audited)[number]) => void audited.push(entry);
  return { audit: { record, recordRead: record }, logAuditAction: record };
});

const { env } = await import('../src/env.js');
const { browser } = await memoryAuth(store);

/** Google's token endpoint: an invented person, no request leaves this computer. */
let email = '';
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, options?: RequestInit) => {
  if (!String(url).startsWith('https://oauth2.googleapis.com/token')) return realFetch(url, options);
  const claims = {
    iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, sub: `google-${email}`, email, email_verified: true, name: 'Invented Officer',
    hd: env.ALLOWED_GOOGLE_WORKSPACE_DOMAIN, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600,
  };
  return Response.json({ access_token: 'invented', token_type: 'Bearer', expires_in: 600, id_token: `${part({ alg: 'none' })}.${part(claims)}.x` });
}) as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
});

beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  audited.length = 0;
});

/** Starts at the sign-in button and comes back from Google with `answer`. */
async function comeBack(answer: string) {
  const officer = browser();
  const start = await officer.post('/sign-in/social', { provider: 'google', callbackURL: '/dashboard', errorCallbackURL: '/login' });
  const state = new URL(start.body.url).searchParams.get('state')!;
  const back = await officer.get(`/callback/google?state=${state}&${answer}`);
  return { officer, back };
}

describe('coming back from Google', () => {
  it('lets an invited officer in and writes one sign-in', async () => {
    email = 'invited@example.test';
    store['invitedUser']!.push({ id: 'i1', email, role: 'ANALYST', policeStationId: 'ps-1', status: 'PENDING', expiresAt: new Date(Date.now() + 60_000) });
    const { back } = await comeBack('code=ok');
    expect(back.location).toBe('/dashboard');
    expect(store['user']![0]).toMatchObject({ email, role: 'ANALYST', policeStationId: 'ps-1' });
    expect(audited.map((entry) => entry.action)).toEqual(['LOGIN']);
  });

  it('sends someone who is not invited back to the sign-in page with the reason', async () => {
    email = 'stranger@example.test';
    const { back } = await comeBack('code=ok');
    expect(back.location).toStartWith('/login?error=not_invited');
    expect(store['user']).toHaveLength(0);
    expect(audited).toEqual([expect.objectContaining({ action: 'LOGIN_FAILED', metadata: { reason: 'not_invited', emailDomain: 'example.test' } })]);
    expect(JSON.stringify(audited)).not.toContain('stranger');
  });

  it('sends a suspended officer back with the reason and names the account in the log', async () => {
    email = 'officer@example.test';
    addOfficer(store, 'u1', email);
    store['account']!.push({ id: 'a1', userId: 'u1', providerId: 'google', accountId: `google-${email}`, createdAt: new Date(), updatedAt: new Date() });
    store['user']![0]!['banned'] = true;
    const { back } = await comeBack('code=ok');
    expect(back.location).toStartWith('/login?error=account_suspended');
    expect(audited).toMatchObject([{ action: 'LOGIN_FAILED', userId: 'u1' }]);
    expect(store['session']).toHaveLength(0);
  });

  it('writes down a sign-in that Google refused', async () => {
    const { back } = await comeBack('error=access_denied');
    expect(back.location).toStartWith('/login?error=access_denied');
    expect(audited).toMatchObject([{ action: 'LOGIN_FAILED', metadata: { reason: 'access_denied' } }]);
  });

  it('writes nothing when the return address is opened by hand', async () => {
    expect((await browser().get('/callback/google?error=access_denied')).status).toBe(302);
    expect((await browser().get('/callback/google?code=x&state=made-up')).status).toBe(302);
    expect(audited).toEqual([]);
  });
});
