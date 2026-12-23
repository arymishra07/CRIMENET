/** An administrator, or an event, asks for a new authenticator. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { addOfficer, emptyStore, memoryDb } from './helpers/sign-in.js';
import { fakeSession, serve } from './helpers/http.js';

const store = emptyStore();
const audited: Array<Record<string, any>> = [];
let session: any;
let auditFails = false;
const db = memoryDb(store);
for (const table of ['viewerToken', 'breakGlassGrant', 'caseAssignment', 'registeredDevice']) db[table] = { deleteMany: async () => ({}), updateMany: async () => ({}) };
db['recertificationCampaign'] = { create: async () => ({}) };
mock.module('../src/lib/db.js', () => ({ default: db }));
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: Record<string, unknown>) => {
    if (auditFails) throw new Error('no audit');
    // Written before it takes effect: what the store held at this moment is kept with the entry.
    audited.push({ ...entry, demandedYet: store['twoFactor']!.some((row) => row['replaceDemandedAt']) });
  };
  return { audit: { record, recordRead: record }, logAuditAction: record };
});

const { env } = await import('../src/env.js');
const requireMfa = env.REQUIRE_MFA;
const { userRouter } = await import('../src/routes/user.routes.js');
const { invitedUserRouter } = await import('../src/routes/invited-user.routes.js');
const { JmlService } = await import('../src/insider/jml.service.js');
const server = serve([['/api/users', userRouter], ['/api/invited-users', invitedUserRouter]]);
afterAll(() => {
  env.REQUIRE_MFA = requireMfa;
  server.close();
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${server.url}${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as any };
};
const PATH = '/api/users/demand-new-authenticator';
const reason = 'Phones of the station were stolen';
const demanded = () => store['twoFactor']!.filter((row) => row['replaceDemandedAt']).map((row) => row['userId']);
const signedIn = () => store['session']!.map((row) => row['userId']);
const demands = () => audited.filter((entry) => entry['metadata']?.change === 'new authenticator demanded');

function add(id: string, role: string, policeStationId: string | null, secondFactor = true) {
  addOfficer(store, id, `${id}@example.test`, role);
  Object.assign(store['user']!.at(-1)!, { policeStationId, twoFactorEnabled: secondFactor });
  store['invitedUser']!.at(-1)!['policeStationId'] = policeStationId;
  if (secondFactor) {
    store['twoFactor']!.push({ id: `f-${id}`, userId: id, secret: `secret-${id}`, setUpAt: new Date(), dueEarlierByDays: 0, replaceDemandedAt: null, pendingId: 'open', pendingSecret: 'x', pendingAt: new Date() });
  }
  store['session']!.push({ id: `s-${id}`, userId: id });
}

beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  audited.length = 0;
  auditFails = false;
  env.REQUIRE_MFA = true;
  store['policeStation']!.push({ id: 'ps-1', name: 'North' }, { id: 'ps-2', name: 'South' });
  add('admin', 'ADMIN', 'ps-1');
  add('u1', 'INSPECTOR', 'ps-1');
  add('u2', 'SUPERVISOR', 'ps-1');
  add('u3', 'INSPECTOR', 'ps-2');
  add('none', 'ANALYST', 'ps-1', false);
  add('gone', 'INSPECTOR', 'ps-1');
  store['user']!.at(-1)!['banned'] = true;
  session = fakeSession({ id: 'admin', role: 'ADMIN' });
});

describe('an administrator demands a new authenticator', () => {
  it('of one account: from the next sign-in, without ending the work of today', async () => {
    const res = await call('POST', PATH, { userId: 'u1', reason });
    expect(res).toMatchObject({ status: 200, body: { data: { accounts: 1 } } });
    expect(demanded()).toEqual(['u1']);
    expect(signedIn()).toContain('u1');
    expect(audited).toMatchObject([{
      action: 'USER_UPDATE', userId: 'admin', resourceType: 'user', resourceId: 'u1', demandedYet: false,
      metadata: { change: 'new authenticator demanded', reason, signedOut: false },
    }]);
  });

  it('at once, when that is chosen', async () => {
    expect((await call('POST', PATH, { userId: 'u1', reason, signOutNow: true })).status).toBe(200);
    expect(signedIn()).not.toContain('u1');
    expect(demands()[0]!['metadata']).toMatchObject({ signedOut: true });
  });

  it('of every active account of one station, and of no other, leaving out the one who asks', async () => {
    session = fakeSession({ id: 'admin', role: 'ADMIN', policeStationId: 'ps-1' });
    const res = await call('POST', PATH, { policeStationId: 'ps-1', reason, signOutNow: true });
    expect(res).toMatchObject({ status: 200, body: { data: { accounts: 2, ownAccountLeftOut: true } } });
    expect(demanded()).toEqual(['u1', 'u2']);
    expect(signedIn()).toEqual(['admin', 'u3', 'none', 'gone']);
    expect(audited).toMatchObject([{ resourceType: 'police-station', resourceId: 'ps-1', metadata: { reason, accountIds: ['u1', 'u2'] } }]);
  });

  it('never removes or weakens the second factor, and closes a change that was under way', async () => {
    await call('POST', PATH, { userId: 'u1', reason });
    expect(store['user']!.find((row) => row['id'] === 'u1')!['twoFactorEnabled']).toBeTrue();
    expect(store['twoFactor']!.find((row) => row['userId'] === 'u1')).toMatchObject({ secret: 'secret-u1', pendingId: null, pendingSecret: null, pendingAt: null });
    // There is no way to take a demand back.
    await call('POST', PATH, { userId: 'u1', reason, replaceDemandedAt: null });
    expect(demanded()).toEqual(['u1']);
  });

  it('is refused without a proper reason or with no clear target', async () => {
    for (const body of [
      undefined, { userId: 'u1' }, { userId: 'u1', reason: '  too short  ' }, { reason }, { userId: 'u1', policeStationId: 'ps-1', reason },
      { userId: 'u1', reason, signOutNow: 'yes' },
    ]) expect([body, (await call('POST', PATH, body)).status]).toEqual([body, 400]);
    expect((await call('POST', PATH, { userId: 'nobody', reason })).status).toBe(404);
    expect((await call('POST', PATH, { policeStationId: 'ps-9', reason })).status).toBe(404);
    expect((await call('POST', PATH, { userId: 'admin', reason })).status).toBe(400);
    expect((await call('POST', PATH, { userId: 'none', reason })).status).toBe(409);
    expect((await call('POST', PATH, { policeStationId: 'ps-2', reason, signOutNow: true })).status).toBe(200);
    expect(demanded()).toEqual(['u3']);
    expect(audited).toHaveLength(1);
  });

  it('is refused without the permission, a fresh code, or a finished sign-in', async () => {
    const body = { userId: 'u3', reason, signOutNow: true };
    for (const role of ['SUPERVISOR', 'INSPECTOR', 'ANALYST', 'FORENSIC_EXPERT', 'AUDIT_LOGGER']) {
      session = fakeSession({ id: 'u2', role, policeStationId: 'ps-2' });
      expect([role, (await call('POST', PATH, body)).status]).toEqual([role, 403]);
    }
    session = fakeSession({ id: 'admin', role: 'ADMIN' });
    session.session.twoFactorVerifiedAt = new Date(Date.now() - 11 * 60_000);
    expect(await call('POST', PATH, body)).toMatchObject({ status: 403, body: { error: 'STEP_UP_REQUIRED' } });
    session = fakeSession({ id: 'admin', role: 'ADMIN' });
    session.session.mustReplaceAuthenticator = true;
    expect(await call('POST', PATH, body)).toMatchObject({ status: 403, body: { error: 'NEW_AUTHENTICATOR_REQUIRED' } });
    expect(await call('GET', '/api/users')).toMatchObject({ status: 403, body: { error: 'NEW_AUTHENTICATOR_REQUIRED' } });
    session = null;
    expect((await call('POST', PATH, body)).status).toBe(401);
    expect(demanded()).toEqual([]);
    expect(signedIn()).toContain('u3');
  });

  it('does nothing when it cannot be written down', async () => {
    auditFails = true;
    expect((await call('POST', PATH, { policeStationId: 'ps-1', reason, signOutNow: true })).status).toBe(500);
    expect(demanded()).toEqual([]);
    expect(signedIn()).toHaveLength(6);
  });
});

describe('events that demand it by themselves', () => {
  it('a suspended account that is restored', async () => {
    expect((await call('POST', '/api/users/gone/restore')).status).toBe(200);
    expect(demanded()).toEqual(['gone']);
    expect(demands()).toMatchObject([{ userId: 'admin', resourceId: 'gone', metadata: { reason: 'account restored after suspension' } }]);
  });

  it('not an account that was never suspended, such as your own', async () => {
    await call('POST', '/api/users/u1/restore');
    await call('POST', '/api/users/admin/restore');
    expect(demanded()).toEqual([]);
  });

  it('a change of role, but not the same role again and not of the one who changes it', async () => {
    await call('PATCH', '/api/invited-users/invite-u1/role', { role: 'INSPECTOR' });
    expect(demanded()).toEqual([]);
    expect((await call('PATCH', '/api/invited-users/invite-u1/role', { role: 'ANALYST' })).status).toBe(200);
    expect(demanded()).toEqual(['u1']);
    expect(demands()).toMatchObject([{ userId: 'admin', metadata: { reason: 'role changed' } }]);
  });

  it('a transfer or promotion from the personnel system, which acts for nobody', async () => {
    const event = { effectiveDate: '2026-12-23' };
    await JmlService.processPersonnelEvent({ ...event, userId: 'u1', eventType: 'transfer', newStationId: 'ps-2' });
    await JmlService.processPersonnelEvent({ ...event, userId: 'u2', eventType: 'promotion', newRole: 'ADMIN' });
    await JmlService.processPersonnelEvent({ ...event, userId: 'none', eventType: 'transfer', newStationId: 'ps-2' });
    await JmlService.processPersonnelEvent({ ...event, userId: 'u3', eventType: 'retirement' });
    expect(demanded()).toEqual(['u1', 'u2']);
    expect(demands()).toMatchObject([{ actorType: 'SYSTEM', metadata: { reason: 'transfer' } }, { actorType: 'SYSTEM', metadata: { reason: 'promotion' } }]);
  });

  it('nothing for an account without a second factor', async () => {
    env.REQUIRE_MFA = false;
    await call('PATCH', '/api/invited-users/invite-none/role', { role: 'FORENSIC_EXPERT' });
    expect(demands()).toEqual([]);
    expect(store['user']!.find((row) => row['id'] === 'none')).toMatchObject({ role: 'FORENSIC_EXPERT', twoFactorEnabled: false });
  });
});

describe('the list of accounts', () => {
  it('says when each authenticator was set up and is due', async () => {
    for (const row of store['user']!) {
      row['_count'] = { sessions: 0 };
      row['twoFactors'] = store['twoFactor']!.filter((factor) => factor['userId'] === row['id']);
    }
    store['twoFactor']!.find((row) => row['userId'] === 'u2')!['replaceDemandedAt'] = new Date();
    const { data } = (await call('GET', '/api/users')).body.data;
    const of = (id: string) => data.find((row: any) => row.id === id).authenticator;
    expect(of('u1')).toEqual({ setUpAt: expect.any(String), setUpBefore: null, dueAt: expect.any(String), state: 'ok' });
    expect(of('u2').state).toBe('demanded');
    expect(of('none')).toBeNull();
    expect(JSON.stringify(data)).not.toContain('secret-');
  });
});
