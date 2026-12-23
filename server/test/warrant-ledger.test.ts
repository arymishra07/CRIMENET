/** A revoked warrant stops working, and only the case's own officers can act on it. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession, serve } from './helpers/http.js';

type Row = Record<string, any>;
let warrants: Row[] = [];
let accesses: Row[] = [];
let ledger: Row[] = [];
let ledgerDown = { grant: false, revoke: false };
let actor = { id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' };
let roleNow: string | null = null;

const matches = (row: Row, where: Row = {}) =>
  Object.entries(where).every(([key, value]) => {
    if (key === 'OR' || key === 'NOT') return true;
    if (value !== null && typeof value === 'object') return 'not' in value ? row[key] !== value.not : true;
    return (row[key] ?? null) === value;
  });
const withAccess = (w: Row | undefined) =>
  w ? { ...w, warrantAccess: accesses.find((a) => a.warrantReqId === w.id) ?? null, case: { id: w.caseId } } : null;
const insert = (table: Row[], prefix: string) => async ({ data }: Row) => {
  const row = { id: `${prefix}-${table.length + 1}`, ...data };
  table.push(row);
  return row;
};
const patch = (table: () => Row[]) => async ({ where, data }: Row) => {
  const found = table().filter((row) => matches(row, where));
  found.forEach((row) => Object.assign(row, data));
  return found[0];
};
const patchMany = (table: () => Row[]) => async ({ where, data }: Row) => {
  const found = table().filter((row) => matches(row, where));
  found.forEach((row) => Object.assign(row, data));
  return { count: found.length };
};

const db: Row = {
  case: { findUnique: async ({ where }: Row) => ({ id: where.id, policeStationId: 'ps-1', classification: 'ROUTINE' }) },
  caseAssignment: { findFirst: async () => null },
  breakGlassGrant: { findFirst: async () => null },
  user: { findUnique: async () => ({ role: roleNow ?? actor.role, banned: false }) },
  warrantRequest: {
    findUnique: async ({ where }: Row) => withAccess(warrants.find((w) => w.id === where.id)),
    create: async (args: Row) => insert(warrants, 'war')(args),
    update: patch(() => warrants),
    updateMany: patchMany(() => warrants),
  },
  warrantAccess: {
    create: async (args: Row) => insert(accesses, 'cuid-access')(args),
    update: patch(() => accesses),
    findFirst: async ({ where }: Row) => accesses.find((a) => matches(a, where)) ?? null,
  },
  ledgerAnchor: { create: async () => ({ id: 'anchor-1' }) },
  $transaction: async (work: any) => (typeof work === 'function' ? work(db) : Promise.all(work)),
};
mock.module('../src/lib/db.js', () => ({ default: db }));
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => fakeSession(actor) } } }));
const record = async () => {};
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/ledger/ledger-client.service.js', () => ({
  anchorOnLedger: async () => null,
  invalidateWarrantCache: () => {},
  grantWarrantOnLedger: async (g: Row) => {
    if (ledgerDown.grant) throw new Error('ledger unreachable');
    const row = { ...g, ledgerId: `ledger-uuid-${ledger.length + 1}`, active: true };
    ledger.push(row);
    return { id: row.ledgerId, grantedAt: new Date().toISOString() };
  },
  revokeWarrantOnLedger: async (id: string) => {
    if (ledgerDown.revoke) throw new Error('ledger unreachable');
    const row = ledger.find((g) => g.ledgerId === id);
    if (!row) throw new Error('invalid input syntax for type uuid');
    row.active = false;
  },
  verifyWarrantOnLedger: async (caseId: string, resource: string, userId: string) => {
    const row = ledger.find((g) => g.active && g.caseId === caseId && g.resource === resource && g.grantedToId === userId);
    return row ? { hasAccess: true, warrantId: row.ledgerId } : { hasAccess: false };
  },
}));

const { warrantRouter } = await import('../src/routes/warrant.routes.js');
const { requireWarrantAccess } = await import('../src/ledger/warrant-verification.service.js');
const server = serve([['/api/warrants', warrantRouter]]);
afterAll(() => server.close());

const post = (path: string, body: unknown = {}) =>
  fetch(`${server.url}/api/warrants${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const approve = () => post('/war-1/approve');
const revoke = () => post('/war-1/revoke', { reason: 'order withdrawn' });
const check = () => requireWarrantAccess('case-1', 'BULK_FINANCIAL_ACCESS', 'insp-1');

beforeEach(() => {
  warrants = [{ id: 'war-1', caseId: 'case-1', resource: 'BULK_FINANCIAL_ACCESS', requestedById: 'insp-1', status: 'PENDING', legalBasis: 'section 94 order', expiresAt: null }];
  accesses = [];
  ledger = [];
  ledgerDown = { grant: false, revoke: false };
  actor = { id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' };
  roleNow = null;
});

describe('an approval of a warrant is somebody else\u2019s', () => {
  const head = { id: 'head-1', role: 'STATION_HEAD', policeStationId: 'ps-1' };

  it('not of the supervisor who asked for it or handed in the order, but of the station head', async () => {
    for (const own of [{ requestedById: 'sup-1' }, { orderEvidenceFile: { uploadedById: 'sup-1' } }]) {
      const before = { ...warrants[0]! };
      Object.assign(warrants[0]!, own);
      expect((await approve()).status).toBe(403);
      warrants[0] = before;
    }
    warrants[0]!.requestedById = 'sup-1';
    actor = head;
    expect((await approve()).status).toBe(200);
    expect(warrants[0]).toMatchObject({ status: 'APPROVED', approvedById: 'head-1' });
  });

  it('not of somebody whose designation changed a moment ago', async () => {
    roleNow = 'INSPECTOR';
    expect((await approve()).status).toBe(403);
    expect(warrants[0]!.status).toBe('PENDING');
    expect(ledger).toEqual([]);
  });

  it('once, when two approve at the same moment', async () => {
    const first = approve();
    actor = head;
    const answers = await Promise.all([first, approve()]);
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(accesses).toHaveLength(1);
  });
});

describe('warrant grant and revoke reach the ledger', () => {
  it('keeps the ledger id at grant and revokes by it, so access stops', async () => {
    expect((await approve()).status).toBe(200);
    expect(accesses[0]!.ledgerGrantId).toBe('ledger-uuid-1');
    await check();
    expect((await revoke()).status).toBe(200);
    expect(ledger[0]!.active).toBeFalse();
    await expect(check()).rejects.toMatchObject({ statusCode: 403 });
  });

  it('approves nothing when the ledger grant does not get through', async () => {
    ledgerDown.grant = true;
    expect((await approve()).status).toBe(503);
    expect(warrants[0]!.status).toBe('PENDING');
    expect(accesses).toHaveLength(0);
  });

  it('says so when the revoke does not reach the ledger, stops access anyway, and can be retried', async () => {
    await approve();
    ledgerDown.revoke = true;
    expect((await revoke()).status).toBe(503);
    await expect(check()).rejects.toMatchObject({ statusCode: 403 });
    ledgerDown.revoke = false;
    expect((await revoke()).status).toBe(200);
    expect(ledger[0]!.active).toBeFalse();
    expect((await revoke()).status).toBe(400);
  });

  it('finds and revokes a grant made before its ledger id was kept', async () => {
    await approve();
    accesses[0]!.ledgerGrantId = null;
    expect((await revoke()).status).toBe(200);
    expect(ledger[0]!.active).toBeFalse();
  });
});

describe('warrant actions are limited to the case', () => {
  it('refuses a supervisor of another station', async () => {
    actor = { id: 'sup-9', role: 'SUPERVISOR', policeStationId: 'ps-9' };
    expect((await approve()).status).toBe(403);
    expect((await post('/war-1/reject', { reason: 'not justified' })).status).toBe(403);
    warrants[0]!.status = 'APPROVED';
    expect((await revoke()).status).toBe(403);
    expect(warrants[0]!.status).toBe('APPROVED');
  });

  it('refuses a request for a case the caller cannot see', async () => {
    actor = { id: 'insp-9', role: 'INSPECTOR', policeStationId: 'ps-9' };
    const res = await post('/', { caseId: 'case-1', resource: 'TOWER_DUMP', legalBasis: 'section 94 order' });
    expect(res.status).toBe(403);
    expect(warrants).toHaveLength(1);
  });

  it('answers 404 for a warrant that does not exist', async () => {
    expect((await post('/war-404/approve')).status).toBe(404);
  });
});
