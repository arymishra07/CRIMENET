/** A court erasure needs a supervisor of the case and an administrator, and both can give it. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession, serve } from './helpers/http.js';

let session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
let request: Record<string, any> = {};
let roleNow: string | null = null;
const audits: Array<Record<string, any>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification: 'ROUTINE' }) },
    caseAssignment: { findFirst: async () => null },
    breakGlassGrant: { findFirst: async () => null },
    user: { findUnique: async () => ({ role: roleNow ?? session.user.role, banned: false }) },
    erasureRequest: {
      findUniqueOrThrow: async () => ({ ...request }),
      update: async ({ data }: { data: object }) => ({ ...Object.assign(request, data) }),
      updateMany: async ({ where, data }: { where: { status?: string }; data: object }) => {
        if (where.status && request.status !== where.status) return { count: 0 };
        Object.assign(request, data);
        return { count: 1 };
      },
    },
  },
}));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/vector/vector-deletion.service.js', () => ({ deleteCaseVectors: async () => {} }));
mock.module('../src/graph/neo4j.client.js', () => ({ default: {}, withReadSession: async () => {} }));
mock.module('../src/graph/graph-projector.service.js', () => ({ CASE_EDGES: 'CALLED', clearCaseEdges: async () => {} }));

const { erasureRouter } = await import('../src/routes/erasure.routes.js');
const server = serve([['/api/erasure', erasureRouter]]);
afterAll(() => server.close());

const post = (path: string) =>
  fetch(`${server.url}/api/erasure${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
const admin = () => fakeSession({ id: 'adm-1', role: 'ADMIN' });

beforeEach(() => {
  session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
  request = { id: 'er-1', caseId: 'case-1', status: 'PENDING', supervisorId: null, adminId: null };
  audits.length = 0;
});

describe('erasure approval', () => {
  it('is fully approved by the case supervisor and then an administrator', async () => {
    expect((await post('/er-1/approve')).status).toBe(200);
    expect(request).toMatchObject({ supervisorId: 'sup-1', status: 'APPROVED_PARTIAL' });
    session = admin();
    expect((await post('/er-1/approve')).status).toBe(200);
    expect(request).toMatchObject({ adminId: 'adm-1', status: 'APPROVED_FULL' });
    expect(audits.filter((a) => a.caseId === 'case-1' && a.outcome === 'SUCCESS')).toHaveLength(2);
  });

  it('takes the approval of the station from its head as well, and not after a change of designation', async () => {
    session = fakeSession({ id: 'head-1', role: 'STATION_HEAD', policeStationId: 'ps-1' });
    roleNow = 'INSPECTOR';
    expect((await post('/er-1/approve')).status).toBe(403);
    expect(request.supervisorId).toBeNull();
    roleNow = null;
    expect((await post('/er-1/approve')).status).toBe(200);
    expect(request).toMatchObject({ supervisorId: 'head-1', status: 'APPROVED_PARTIAL' });
  });

  it('refuses a supervisor of another station', async () => {
    session = fakeSession({ id: 'sup-9', role: 'SUPERVISOR', policeStationId: 'ps-9' });
    expect((await post('/er-1/approve')).status).toBe(403);
    expect(request.supervisorId).toBeNull();
  });

  it('refuses other roles, and keeps requesting and running it to administrators', async () => {
    session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
    expect((await post('/er-1/approve')).status).toBe(403);
    session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
    expect((await post('/request')).status).toBe(403);
    expect((await post('/er-1/execute')).status).toBe(403);
  });
});
