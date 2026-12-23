/** Case access denies by default: no station, read-only assignment, unresolvable case, warrant case id. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import express, { Router } from 'express';
import { fakeSession } from './helpers/http.js';

let session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
let assignment: { role: string } | null = null;
let grant: { id: string; expiresAt: Date } | null = null;
let auditDown = false;
const warrantCases: string[] = [];
const handled = mock(() => undefined);

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification: 'ROUTINE' }) },
    caseAssignment: { findFirst: async () => assignment },
    breakGlassGrant: { findFirst: async () => grant },
  },
}));
const record = async () => {
  if (auditDown) throw new Error('audit store unavailable');
};
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/ledger/warrant-verification.service.js', () => ({
  requireWarrantAccess: async (caseId: string) => void warrantCases.push(caseId),
}));

const { resolveCaseAccess } = await import('../src/auth/case-access.service.js');
const { requirePermission, requireWarrant } = await import('../src/auth/rbac.middleware.js');
const { requireAuth } = await import('../src/middleware/require-auth.middleware.js');
const { errorHandler } = await import('../src/middleware/error-handler.middleware.js');

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.post('/watch-list', requireWarrant('BULK_FINANCIAL_ACCESS'), (_req, res) => void res.json({ ok: handled() }));
router.get('/gone', requirePermission('case', 'read', { caseResolver: async () => null }), (_req, res) => void res.json({ ok: handled() }));

const app = express();
app.use(express.json());
app.use('/api/cases/:id/money', router);
app.use(errorHandler);
const server = app.listen(0);
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/cases/case-1/money`;
afterAll(() => void server.close());

beforeEach(() => {
  session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
  assignment = null;
  grant = null;
  auditDown = false;
  warrantCases.length = 0;
  handled.mockClear();
});

describe('resolveCaseAccess', () => {
  it('a supervisor without a station has no station scope', async () => {
    const result = await resolveCaseAccess({ id: 'sup-2', role: 'SUPERVISOR' }, 'case-1', 'read');
    expect(result.allowed).toBeFalse();
  });

  it('a viewer assignment reads and does not write', async () => {
    assignment = { role: 'VIEWER' };
    const inspector = { id: 'insp-1', role: 'INSPECTOR' as const, policeStationId: 'ps-1' };
    expect((await resolveCaseAccess(inspector, 'case-1', 'read')).allowed).toBeTrue();
    for (const action of ['update', 'upload', 'decide', 'approveWrite', 'proposeWrite', 'export', 'write']) {
      expect([action, (await resolveCaseAccess(inspector, 'case-1', action)).allowed]).toEqual([action, false]);
    }
    assignment = { role: 'CO_INVESTIGATOR' };
    expect((await resolveCaseAccess(inspector, 'case-1', 'update')).allowed).toBeTrue();
  });

  it('break-glass access fails when it cannot be audited', async () => {
    grant = { id: 'bg-1', expiresAt: new Date(Date.now() + 3_600_000) };
    auditDown = true;
    const inspector = { id: 'insp-1', role: 'INSPECTOR' as const, policeStationId: 'ps-1' };
    expect(resolveCaseAccess(inspector, 'case-1', 'read')).rejects.toThrow('audit store unavailable');
  });
});

describe('middleware', () => {
  it('refuses when the target case cannot be resolved', async () => {
    const res = await fetch(`${url}/gone`);
    expect(res.status).toBe(404);
    expect(handled).not.toHaveBeenCalled();
  });

  it('checks the warrant against the case in the path, whatever the client sends', async () => {
    const res = await fetch(`${url}/watch-list?caseId=case-with-warrant`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ caseId: 'case-with-warrant' }),
    });
    expect(res.status).toBe(200);
    expect(warrantCases).toEqual(['case-1']);
  });
});
