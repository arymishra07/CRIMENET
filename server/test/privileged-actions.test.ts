/** Actions that ask for a fresh code, and what a change to an account does to its open sessions. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { emptyStore, addOfficer, memoryDb } from './helpers/sign-in.js';
import { fakeSession, serve } from './helpers/http.js';

const store = emptyStore();
const audited: Array<Record<string, any>> = [];
let session: any;
mock.module('../src/lib/db.js', () => ({ default: memoryDb(store) }));
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: Record<string, unknown>) => void audited.push(entry);
  return { audit: { record, recordRead: record }, logAuditAction: record };
});

const { env } = await import('../src/env.js');
const requireMfa = env.REQUIRE_MFA;
const { userRouter } = await import('../src/routes/user.routes.js');
const { invitedUserRouter } = await import('../src/routes/invited-user.routes.js');
const { registerRoutes } = await import('../src/routes/index.js');
const { getRegisteredRoutes } = await import('../src/utils/route-registry.js');
const server = serve([['/api/users', userRouter], ['/api/invited-users', invitedUserRouter]]);
afterAll(() => {
  env.REQUIRE_MFA = requireMfa;
  server.close();
});

const call = async (method: string, path: string, body: unknown = {}) => {
  const res = await fetch(`${server.url}${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const openSession = (userId: string) => store['session']!.push({ id: `s-${userId}`, userId });
const user = (id: string) => store['user']!.find((row) => row['id'] === id)!;
const change = () => audited.filter((entry) => entry['resourceType'] === 'user');

beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  audited.length = 0;
  env.REQUIRE_MFA = true;
  addOfficer(store, 'admin', 'admin@example.test', 'ADMIN');
  addOfficer(store, 'u1', 'officer@example.test', 'ANALYST');
  store['invitedUser']![1]!['policeStationId'] = 'ps-1';
  openSession('u1');
  session = fakeSession({ id: 'admin', role: 'ADMIN' });
});

describe('a privileged action', () => {
  it('is one of these, and each asks for a fresh code', () => {
    const asking = getRegisteredRoutes(registerRoutes).filter((route) => route.freshCode).map((route) => `${route.method} ${route.path}`);
    expect(asking.sort()).toEqual([
      'GET /api/cases/:id/export/:exportId/download',
      'GET /api/released-packages/:id/download',
      'PATCH /api/invited-users/:id/role',
      'PATCH /api/station/appointments/:id/role',
      'POST /api/access-requests/:id/items/:itemId/decide',
      'POST /api/access/break-glass',
      'POST /api/cases/:caseId/team',
      'POST /api/cases/:id/export',
      'POST /api/cases/:id/export/:exportId/approve',
      'POST /api/cases/:id/export/:exportId/refuse',
      'POST /api/cases/:id/export/:exportId/releases',
      'POST /api/cases/:id/export/:exportId/withdraw',
      'POST /api/cases/:id/releases/:releaseId/withdraw',
      'POST /api/direct-access/changes/:id/look',
      'POST /api/entity-resolution/merges/:id/undo',
      'POST /api/erasure/:id/approve',
      'POST /api/erasure/:id/execute',
      'POST /api/erasure/:id/finish',
      'POST /api/erasure/:id/inventory',
      'POST /api/erasure/:id/refuse',
      'POST /api/erasure/:id/rehearse',
      'POST /api/erasure/:id/withdraw',
      'POST /api/erasure/request',
      'POST /api/evidence/:id/original',
      'POST /api/invited-users',
      'POST /api/second-reader/approval',
      'POST /api/second-reader/approval/withdraw',
      'POST /api/station/appointments',
      'POST /api/station/appointments/:id/revoke',
      'POST /api/station/sign-in/:id/block',
      'POST /api/station/sign-in/:id/demand-authenticator',
      'POST /api/station/sign-in/:id/end-sessions',
      'POST /api/station/sign-in/:id/lift-block',
      'POST /api/unmask',
      'POST /api/users/:id/end-sessions',
      'POST /api/users/:id/reset-second-factor',
      'POST /api/users/:id/restore',
      'POST /api/users/:id/suspend',
      'POST /api/users/demand-new-authenticator',
      'POST /api/warrants/:id/approve',
    ]);
  });

  it('is refused when the last code is more than ten minutes old, and nothing changes', async () => {
    session.session.twoFactorVerifiedAt = new Date(Date.now() - 11 * 60_000);
    const res = await call('POST', '/api/users/u1/suspend');
    expect(res).toMatchObject({ status: 403, body: { error: 'STEP_UP_REQUIRED' } });
    expect(user('u1')['banned']).toBeFalse();

    session.session.twoFactorVerifiedAt = new Date(Date.now() - 9 * 60_000);
    expect((await call('POST', '/api/users/u1/suspend')).status).toBe(200);
  });

  it('goes ahead without one only where the setting is off and the account has no second factor', async () => {
    env.REQUIRE_MFA = false;
    session.session.twoFactorVerifiedAt = null;
    expect((await call('POST', '/api/users/u1/suspend')).status).toBe(403);
    session.user.twoFactorEnabled = false;
    expect((await call('POST', '/api/users/u1/suspend')).status).toBe(200);
  });
});

describe('a change of role', () => {
  it('reaches the account at once, signs it out and is written down with both roles', async () => {
    expect((await call('PATCH', '/api/invited-users/invite-u1/role', { role: 'INSPECTOR' })).status).toBe(200);
    expect(user('u1')['role']).toBe('INSPECTOR');
    expect(store['invitedUser']![1]!['role']).toBe('INSPECTOR');
    expect(store['session']).toEqual([]);
    expect(change()).toMatchObject([{ action: 'USER_UPDATE', resourceId: 'u1', before: { role: 'ANALYST' }, after: { role: 'INSPECTOR' } }]);
  });

  it('is refused for a role that does not exist, a station role without a station, and your own account', async () => {
    expect((await call('PATCH', '/api/invited-users/invite-u1/role', { role: 'ROOT' })).status).toBe(400);
    store['invitedUser']![1]!['policeStationId'] = null;
    expect((await call('PATCH', '/api/invited-users/invite-u1/role', { role: 'SUPERVISOR' })).status).toBe(400);
    expect((await call('PATCH', '/api/invited-users/invite-admin/role', { role: 'ANALYST' })).status).toBe(400);
    expect((await call('PATCH', '/api/invited-users/none/role', { role: 'ANALYST' })).status).toBe(404);
    expect(user('u1')['role']).toBe('ANALYST');
    expect(store['session']).toHaveLength(1);
  });
});

describe('taking access away', () => {
  it('ends the open sessions of the account', async () => {
    expect((await call('POST', '/api/invited-users/invite-u1/revoke')).status).toBe(200);
    expect(store['invitedUser']![1]!['status']).toBe('REVOKED');
    expect(store['session']).toEqual([]);
  });

  it('is refused for your own account', async () => {
    expect((await call('POST', '/api/invited-users/invite-admin/revoke')).status).toBe(400);
    expect(store['invitedUser']![0]!['status']).toBe('ACTIVE');
  });
});

describe('resetting a lost second factor', () => {
  const path = '/api/users/u1/reset-second-factor';
  const reason = 'Phone lost, identity checked in person';
  beforeEach(() => {
    user('u1')['twoFactorEnabled'] = true;
    store['twoFactor']!.push({ id: 't1', userId: 'u1' });
    store['passkey']!.push({ id: 'p1', userId: 'u1' });
  });

  it('removes it, signs the account out, raises an alert and is written down with the reason', async () => {
    expect((await call('POST', path, { reason })).status).toBe(200);
    expect(user('u1')['twoFactorEnabled']).toBeFalse();
    expect([store['twoFactor'], store['passkey'], store['session']]).toEqual([[], [], []]);
    expect(store['securityAlert']).toMatchObject([{ userId: 'u1', kind: 'SECOND_FACTOR_RESET' }]);
    expect(change()).toMatchObject([{ action: 'USER_UPDATE', actorType: 'USER', userId: 'admin', resourceId: 'u1', metadata: { change: 'second factor reset', reason } }]);
  });

  it('does nothing without a reason, for your own account, or for someone who is not an administrator', async () => {
    expect((await call('POST', path)).status).toBe(400);
    expect((await call('POST', '/api/users/admin/reset-second-factor', { reason })).status).toBe(400);
    session = fakeSession({ id: 'u2', role: 'SUPERVISOR', policeStationId: 'ps-1' });
    expect((await call('POST', path, { reason })).status).toBe(403);
    expect(user('u1')['twoFactorEnabled']).toBeTrue();
    expect(store['session']).toHaveLength(1);
  });

  it('does nothing when the audit entry cannot be written', async () => {
    const { resetSecondFactor } = await import('../src/auth/second-factor-reset.service.js');
    const push = audited.push;
    audited.push = () => { throw new Error('no audit'); };
    await expect(resetSecondFactor('u1', { operatorId: 'sup-1' }, reason)).rejects.toThrow('no audit');
    audited.push = push;
    expect(user('u1')['twoFactorEnabled']).toBeTrue();
  });
});
