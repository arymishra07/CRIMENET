/** The station head fills the posts, the cyber security head looks after the sign-in, and neither does the work of the other. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { addOfficer, emptyStore, memoryDb } from './helpers/sign-in.js';
import { fakeSession, serve } from './helpers/http.js';

type Row = Record<string, any>;
const store = emptyStore();
const db = memoryDb(store);
let audited: Row[] = [];
let log: Row[] = [];
let logQuery: Row = {};
let session: ReturnType<typeof fakeSession>;

// The helper answers a create with nothing; the services read the new row.
for (const name of ['invitedUser', 'emergencyBlock']) {
  db[name].create = async ({ data }: Row) => {
    if (name === 'invitedUser' && store[name]!.some((row) => row['email'] === data.email)) throw new Error('taken');
    const row = { id: `${name}-${store[name]!.length + 1}`, status: 'PENDING', blockedAt: new Date(), liftedAt: null, createdAt: new Date(), ...data };
    store[name]!.push(row);
    return row;
  };
}
const findUsers = db['user'].findMany;
db['user'].findMany = async (args: Row) => {
  const { role, ...where } = args['where'] ?? {};
  const rows: Row[] = await findUsers({ where });
  return rows.filter((row) => !role?.notIn?.includes(row['role'])).map((row) => ({
    ...row, twoFactors: store['twoFactor']!.filter((factor) => factor['userId'] === row['id']), _count: { sessions: store['session']!.filter((one) => one['userId'] === row['id']).length },
  }));
};
db['user'].findFirst = async ({ where: { role, ...where } }: Row) => (await findUsers({ where })).find((row: Row) => !role?.notIn?.includes(row['role'])) ?? null;
db['auditLog'] = { findMany: async (query: Row) => ((logQuery = query), log) };
mock.module('../src/lib/db.js', () => ({ default: db }));
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: Row) => void audited.push(entry);
  return { audit: { record, recordRead: record }, logAuditAction: record };
});

const { stationRouter } = await import('../src/routes/station.routes.js');
const { userRouter } = await import('../src/routes/user.routes.js');
const server = serve([['/api/station', stationRouter], ['/api/users', userRouter]]);
afterAll(() => server.close());

const as = (id: string, role: string, policeStationId = 'ps-1') => (session = fakeSession({ id, role, policeStationId }));
async function call(method: string, path: string, body: object = {}) {
  const res = await fetch(`${server.url}/api/${path}`, { method, ...(method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as Row };
}
/** What was written down about accounts, without the plain entry of each request. */
const changes = () => audited.filter((entry) => entry['metadata']?.change);
const reason = 'The phone was stolen this morning';
const user = (id: string) => store['user']!.find((row) => row['id'] === id)!;
const signedIn = (id: string) => store['session']!.some((row) => row['userId'] === id);
const block = (id: string) => call('POST', `station/sign-in/${id}/block`, { reason });
const lift = (id: string) => call('POST', `station/sign-in/${id}/lift-block`, { reason });

function add(id: string, role: string, policeStationId = 'ps-1') {
  addOfficer(store, id, `${id}@example.test`, role);
  Object.assign(user(id), { policeStationId, twoFactorEnabled: true });
  Object.assign(store['invitedUser']!.at(-1)!, { policeStationId, createdAt: new Date('2026-12-01T00:00:00Z') });
  store['twoFactor']!.push({ id: `f-${id}`, userId: id, setUpAt: new Date(), countedFrom: new Date(), dueEarlierByDays: 0, replaceDemandedAt: null });
  store['session']!.push({ id: `s-${id}`, userId: id });
}

beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  audited = [];
  log = [];
  add('head', 'STATION_HEAD');
  add('cyber', 'CYBER_SECURITY_HEAD');
  add('sup', 'SUPERVISOR');
  add('insp', 'INSPECTOR');
  add('admin', 'ADMIN');
  add('far', 'INSPECTOR', 'ps-2');
  as('cyber', 'CYBER_SECURITY_HEAD');
});

describe('sign-in security of a station', () => {
  it('lists the accounts of the own station without administrators, and nothing of a case', async () => {
    const { body } = await call('GET', 'station/sign-in');
    expect(body['data'].map(({ id }: Row) => id)).toEqual(['head', 'cyber', 'sup', 'insp']);
    expect(body['data'][3]).toEqual({
      id: 'insp', name: 'insp', role: 'INSPECTOR', suspended: false, twoStepOn: true, authenticator: expect.objectContaining({ state: 'ok' }), openSessions: 1, block: null, isYou: false,
    });
  });

  it('demands a new authenticator and ends sessions', async () => {
    expect((await call('POST', 'station/sign-in/insp/demand-authenticator', { reason })).status).toBe(200);
    expect(store['twoFactor']!.find((row) => row['userId'] === 'insp')!['replaceDemandedAt']).toBeInstanceOf(Date);
    expect((await call('POST', 'station/sign-in/insp/end-sessions')).body['data']).toEqual({ ended: 1 });
    expect(signedIn('insp')).toBeFalse();
    expect(changes().map((entry) => [entry['userId'], entry['resourceId'], entry['metadata'].change].join())).toEqual(['cyber,insp,new authenticator demanded', 'cyber,insp,sessions ended']);
  });

  it('stops at the own station, at administrators and at the own account', async () => {
    for (const action of ['demand-authenticator', 'end-sessions', 'block']) {
      for (const [id, status] of [['far', 404], ['admin', 404], ['nobody', 404], ['cyber', 400]] as const) {
        expect([action, id, (await call('POST', `station/sign-in/${id}/${action}`, { reason })).status]).toEqual([action, id, status]);
      }
    }
    expect(store['session']).toHaveLength(6);
    expect(store['user']!.filter((row) => row['banned'])).toEqual([]);
  });

  it('needs a fresh code for each change', async () => {
    session.session.twoFactorVerifiedAt = new Date(Date.now() - 11 * 60_000) as never;
    for (const action of ['demand-authenticator', 'end-sessions', 'block']) expect((await call('POST', `station/sign-in/insp/${action}`, { reason })).body['error']).toBe('STEP_UP_REQUIRED');
  });
});

describe('an emergency block', () => {
  it('closes the account at once, with a reason, once', async () => {
    expect((await call('POST', 'station/sign-in/insp/block', {})).status).toBe(400);
    expect((await Promise.all([block('insp'), block('insp')])).map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(user('insp')['banned']).toBeTrue();
    expect(signedIn('insp')).toBeFalse();
    expect(store['emergencyBlock']).toMatchObject([{ userId: 'insp', policeStationId: 'ps-1', blockedById: 'cyber', reason, liftedAt: null }]);
    expect(changes()).toMatchObject([{ action: 'USER_BAN', userId: 'cyber', resourceId: 'insp' }]);
  });

  it('is lifted by the station head, who then finds a new authenticator demanded, and not by the one who blocked', async () => {
    await block('insp');
    expect((await lift('insp')).status).toBe(403);
    as('sup', 'SUPERVISOR');
    expect((await lift('insp')).status).toBe(403);
    as('head', 'STATION_HEAD', 'ps-2');
    expect((await lift('insp')).status).toBe(404);
    as('head', 'STATION_HEAD');
    expect((await call('GET', 'station/sign-in')).body['data'][3].block).toMatchObject({ reason, blockedBy: 'cyber' });
    expect((await lift('insp')).status).toBe(200);
    expect(user('insp')).toMatchObject({ banned: false, banReason: null });
    expect(store['emergencyBlock']).toMatchObject([{ liftedById: 'head', liftedReason: reason }]);
    expect(store['twoFactor']!.find((row) => row['userId'] === 'insp')!['replaceDemandedAt']).toBeInstanceOf(Date);
    expect((await lift('insp')).status).toBe(409);
  });

  it('of somebody who was the cyber security head before is still not lifted by the one who blocked', async () => {
    await block('insp');
    user('cyber')['role'] = 'STATION_HEAD';
    as('cyber', 'STATION_HEAD');
    expect((await lift('insp')).status).toBe(403);
    expect(user('insp')['banned']).toBeTrue();
  });

  it('is not written or lifted by somebody whose designation changed a moment ago', async () => {
    user('cyber')['role'] = 'INSPECTOR';
    expect((await block('insp')).status).toBe(403);
    expect(user('insp')['banned']).toBeFalse();
    user('cyber')['role'] = 'CYBER_SECURITY_HEAD';
    await block('insp');
    user('head')['role'] = 'ANALYST';
    as('head', 'STATION_HEAD');
    expect((await lift('insp')).status).toBe(403);
    expect(user('insp')['banned']).toBeTrue();
  });

  it('of the station head is lifted by an administrator, and a suspension by an administrator is not lifted by the head', async () => {
    await block('head');
    as('head', 'STATION_HEAD');
    expect((await lift('head')).status).toBe(400);
    as('admin', 'ADMIN');
    expect((await call('POST', 'users/head/restore')).status).toBe(200);
    expect(user('head')['banned']).toBeFalse();
    expect(store['emergencyBlock']).toMatchObject([{ liftedById: 'admin' }]);

    as('cyber', 'CYBER_SECURITY_HEAD');
    await block('insp');
    as('admin', 'ADMIN');
    await call('POST', 'users/insp/suspend');
    as('head', 'STATION_HEAD');
    expect((await lift('insp')).status).toBe(409);
    expect(user('insp')['banned']).toBeTrue();
    expect(store['emergencyBlock']!.at(-1)!['liftedAt']).toBeNull();
  });
});

describe('the log of a station', () => {
  const secret = { caseId: 'case-77', resourceId: 'ev-77', requestId: 'req-77', purpose: 'Statement of Sunita Deshmukh' };
  it('says who did what and when, and leaves out the case, the file and every text', async () => {
    log = [
      { ...secret, seq: 9n, createdAt: new Date(0), userId: 'insp', action: 'EVIDENCE_VIEW', outcome: 'SUCCESS', resourceType: 'evidence', metadata: { fileName: 'Sunita.pdf', change: 'Sunita' }, ipAddress: '10.0.0.1' },
      { seq: 8n, createdAt: new Date(0), userId: 'admin', action: 'USER_UPDATE', outcome: 'SUCCESS', caseId: null, resourceType: 'user', resourceId: 'insp', metadata: { change: 'restored', reason: 'case-77' }, ipAddress: null },
      { seq: 7n, createdAt: new Date(0), userId: 'admin', action: 'USER_UPDATE', outcome: 'SUCCESS', caseId: null, resourceType: 'user', resourceId: 'far', metadata: { change: 'restored' }, ipAddress: null },
    ];
    const { body } = await call('GET', 'station/log?before=10');
    expect(body['data']).toEqual([
      { seq: '9', at: new Date(0).toISOString(), officer: 'insp', action: 'EVIDENCE_VIEW', outcome: 'SUCCESS', aboutCase: true, account: null, change: null, ipAddress: '10.0.0.1' },
      { seq: '8', at: new Date(0).toISOString(), officer: 'admin', action: 'USER_UPDATE', outcome: 'SUCCESS', aboutCase: false, account: 'insp', change: 'restored', ipAddress: null },
      { seq: '7', at: new Date(0).toISOString(), officer: 'admin', action: 'USER_UPDATE', outcome: 'SUCCESS', aboutCase: false, account: null, change: null, ipAddress: null },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/77|Sunita/);
    expect(logQuery['where']).toMatchObject({ userId: { in: ['head', 'cyber', 'sup', 'insp', 'admin'] }, action: { not: 'TRIPWIRE_HIT' }, seq: { lt: 10n } });
  });

  it('is for the cyber security head alone', async () => {
    for (const role of ['STATION_HEAD', 'SUPERVISOR', 'INSPECTOR', 'UPLOADER', 'PROSECUTOR']) {
      as('head', role);
      expect([role, (await call('GET', 'station/log')).status]).toEqual([role, 403]);
    }
  });
});

describe('the posts of a station', () => {
  const invite = (email: string, role: string) => call('POST', 'station/appointments', { email, role });
  beforeEach(() => as('head', 'STATION_HEAD'));

  it('are filled by its head: invited to the own station, changed, and taken away', async () => {
    expect((await invite('New.Officer@example.test', 'UPLOADER')).status).toBe(201);
    expect(store['invitedUser']!.at(-1)).toMatchObject({ email: 'new.officer@example.test', role: 'UPLOADER', policeStationId: 'ps-1', invitedById: 'head' });
    expect((await call('PATCH', 'station/appointments/invite-insp/role', { role: 'ANALYST' })).status).toBe(200);
    expect([user('insp')['role'], signedIn('insp')]).toEqual(['ANALYST', false]);
    expect((await call('POST', 'station/appointments/invite-sup/revoke')).status).toBe(200);
    expect([store['invitedUser']!.find((row) => row['id'] === 'invite-sup')!['status'], signedIn('sup')]).toEqual(['REVOKED', false]);
    const { body } = await call('GET', 'station/appointments');
    expect(body['data'].posts.map(({ role, mayChange }: Row) => [role, mayChange])).toEqual([
      ['UPLOADER', true], ['STATION_HEAD', false], ['CYBER_SECURITY_HEAD', true], ['SUPERVISOR', false], ['ANALYST', true], ['ADMIN', false],
    ]);
  });

  it('are not the own one, not those an administrator fills, and not those of another station', async () => {
    for (const role of ['ADMIN', 'AUDIT_LOGGER', 'STATION_HEAD', 'PROSECUTOR', 'CONSTABLE']) {
      expect([role, (await invite('x@example.test', role)).status]).toEqual([role, 403]);
      expect([role, (await call('PATCH', 'station/appointments/invite-insp/role', { role })).status]).toEqual([role, 403]);
    }
    for (const [id, status] of [['invite-head', 400], ['invite-admin', 403], ['invite-far', 404], ['none', 404]] as const) {
      expect([id, (await call('PATCH', `station/appointments/${id}/role`, { role: 'ANALYST' })).status]).toEqual([id, status]);
      expect([id, (await call('POST', `station/appointments/${id}/revoke`)).status]).toEqual([id, status]);
    }
    expect(store['user']!.map((row) => row['role'])).toEqual(['STATION_HEAD', 'CYBER_SECURITY_HEAD', 'SUPERVISOR', 'INSPECTOR', 'ADMIN', 'INSPECTOR']);
  });

  it('are never filled by the cyber security head or a supervisor', async () => {
    for (const role of ['CYBER_SECURITY_HEAD', 'SUPERVISOR']) {
      as('cyber', role);
      expect([(await call('GET', 'station/appointments')).status, (await invite('x@example.test', 'INSPECTOR')).status]).toEqual([403, 403]);
    }
  });
});
