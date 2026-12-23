/** Nothing can delete a case's evidence: not an approved erasure, not a repeated one, not the retention job. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { S3Client } from '@aws-sdk/client-s3';
import { fakeSession, serve } from './helpers/http.js';

const deleted: string[] = [];
const deletes = (what: string) => async () => {
  deleted.push(what);
  return { count: 1 };
};
S3Client.prototype.send = deletes('stored files') as never;

const admin = fakeSession({ id: 'adm-1', role: 'ADMIN' });
const otherAdmin = fakeSession({ id: 'adm-2', role: 'ADMIN' });
const supervisor = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
let session = admin;
let request: Record<string, any> = {};
let policies: object[] = [];
const audits: Array<Record<string, any>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);

const db: Record<string, any> = {
  case: {
    findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification: 'ROUTINE' }),
    findMany: async () => [{ id: 'case-1' }],
    update: deletes('case text'),
    updateMany: async () => ({ count: 1 }),
    deleteMany: deletes('cases'),
  },
  caseAssignment: { findFirst: async () => null },
  breakGlassGrant: { findFirst: async () => null },
  user: { findUnique: async () => ({ role: session.user.role, banned: false }) },
  evidenceFile: { findMany: async () => [{ storageKey: 'a' }, { storageKey: 'b' }], updateMany: deletes('file records') },
  personCase: { deleteMany: deletes('people links') },
  retentionPolicy: { findMany: async () => policies },
  erasureRequest: {
    create: async ({ data }: { data: object }) => ({ ...(request = { id: 'er-1', supervisorId: null, adminId: null, ...data }) }),
    findUniqueOrThrow: async () => ({ ...request }),
    update: async ({ data }: { data: object }) => ({ ...Object.assign(request, data) }),
    updateMany: async ({ where, data }: { where: { status?: string }; data: object }) => {
      if (where.status && request.status !== where.status) return { count: 0 };
      Object.assign(request, data);
      return { count: 1 };
    },
  },
};
db.$transaction = async (run: (tx: unknown) => unknown) => run(db);

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({ default: db }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/vector/vector-deletion.service.js', () => ({ deleteCaseVectors: deletes('vectors') }));
mock.module('../src/graph/neo4j.client.js', () => ({
  default: { session: () => ({ run: deletes('graph'), close: async () => {} }) },
  withReadSession: async () => { throw new Error('No graph in this test'); },
}));
mock.module('../src/graph/graph-projector.service.js', () => ({ CASE_EDGES: 'CALLED', clearCaseEdges: deletes('graph') }));
mock.module('../src/ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => {} }));
const realEnv = (await import('../src/env.js')).env;
mock.module('../src/env.js', () => ({ env: { ...realEnv, RETENTION_DRY_RUN: false } }));

const { erasureRouter } = await import('../src/routes/erasure.routes.js');
const { executeErasure } = await import('../src/ops/erasure.service.js');
const { runRetentionJob } = await import('../src/ops/retention.job.js');
const server = serve([['/api/erasure', erasureRouter]]);
afterAll(() => server.close());

const post = async (path: string, body: object = {}) => {
  const res = await fetch(`${server.url}/api/erasure${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};
const retention = () =>
  (runRetentionJob as unknown as { fn: (ctx: object) => Promise<Record<string, unknown>> }).fn({
    step: { run: (_name: string, work: () => unknown) => work() },
  });

beforeEach(() => {
  session = admin;
  request = { id: 'er-1', caseId: 'case-1', requesterId: 'adm-9', reason: 'order', supervisorId: 'sup-1', adminId: 'adm-1', status: 'APPROVED_FULL' };
  policies = [];
  deleted.length = 0;
  audits.length = 0;
});

describe('court erasure while it is switched off', () => {
  it('deletes nothing for a fully approved request, keeps the request and records the attempt', async () => {
    const answer = await post('/er-1/execute');
    expect(deleted).toEqual([]);
    expect(answer.status).toBe(409);
    expect(answer.body.message).toContain('Nothing was deleted');
    expect(request.status).toBe('APPROVED_FULL');
    expect(audits).toContainEqual(
      expect.objectContaining({ action: 'ERASE', outcome: 'DENIED', userId: 'adm-1', caseId: 'case-1', resourceId: 'er-1' }),
    );
  });

  it('deletes nothing when several workers run an old request again, whatever its state', async () => {
    for (const status of ['APPROVED_FULL', 'FAILED', 'PENDING', 'COMPLETED']) {
      request.status = status;
      const runs = await Promise.allSettled([1, 2, 3].map(() => executeErasure('er-1', 'worker')));
      expect(runs.every((run) => run.status === 'rejected')).toBe(true);
      expect(request.status).toBe(status);
    }
    expect(deleted).toEqual([]);
  });

  it('still takes a request and two approvals given at the same moment, and says it will not run', async () => {
    const asked = await post('/request', { caseId: 'case-1', reason: 'Order 12/2026' });
    expect(asked.status).toBe(201);
    expect(asked.body.data).toMatchObject({ status: 'PENDING', execution: 'SUSPENDED' });
    expect(audits).toContainEqual(expect.objectContaining({ caseId: 'case-1', resourceId: 'er-1', metadata: { step: 'request' } }));

    const { approveErasure } = await import('../src/ops/erasure.service.js');
    await Promise.all([approveErasure('er-1', supervisor.user as never), approveErasure('er-1', otherAdmin.user as never)]);
    expect(request).toMatchObject({ supervisorId: 'sup-1', adminId: 'adm-2', status: 'APPROVED_FULL' });
    expect(deleted).toEqual([]);
  });

  it('refuses a request without a case or a reason', async () => {
    expect((await post('/request', { reason: 'Order 12/2026' })).status).toBe(400);
    expect((await post('/request', { caseId: 'case-1', reason: ' ' })).status).toBe(400);
  });
});

describe('the nightly retention job', () => {
  it('does not erase cases, and does not say it did', async () => {
    policies = [{ category: 'CASE_DATA', days: 1, action: 'ERASE' }];
    const report = await retention();
    expect(deleted).toEqual([]);
    expect(report).toMatchObject({ casesPruned: 0, casesBlocked: 1 });
  });

  it('still archives', async () => {
    policies = [{ category: 'CASE_DATA', days: 1, action: 'SOFT_DELETE' }];
    expect(await retention()).toMatchObject({ casesPruned: 1, casesBlocked: 0 });
  });
});
