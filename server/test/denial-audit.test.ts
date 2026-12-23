/** Every refusal of a permission leaves one audit entry, and only one. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { Router } from 'express';
import { fakeSession, serve } from './helpers/http.js';

let session = fakeSession({ id: 'u1', role: 'INSPECTOR', policeStationId: 'ps-1' });
let assignment: { role: string } | null = null;
const audits: Array<Record<string, any>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification: 'ROUTINE' }) },
    caseAssignment: { findFirst: async () => assignment },
    breakGlassGrant: { findFirst: async () => null },
    evidenceFile: { findUnique: async () => ({ id: 'ev-1', caseId: 'case-1' }) },
    accessGrant: { findFirst: async () => null },
    registeredDevice: { findUniqueOrThrow: async () => ({ id: 'd1', userId: 'someone-else' }) },
    chatThread: { findUnique: async () => ({ userId: 'someone-else', caseId: 'case-1' }) },
  },
}));
mock.module('../src/audit/audit.service.js', () => ({
  audit: { record, recordRead: record },
  logAuditAction: async (e: Record<string, unknown>) => record({ outcome: 'DENIED', ...e }),
}));

const { cdrRouter } = await import('../src/routes/cdr.routes.js');
const { moneyRouter } = await import('../src/routes/money.routes.js');
const { memoryRouter } = await import('../src/routes/memory.routes.js');
const { dlpRouter } = await import('../src/routes/dlp.routes.js');
const { resolveEvidenceAccess } = await import('../src/access/access-grant.service.js');
const { withAudit } = await import('../src/middleware/audit.middleware.js');
const { requireAuth } = await import('../src/middleware/require-auth.middleware.js');
const { asyncHandler } = await import('../src/utils/async-handler.js');

const probe = Router();
probe.get('/evidence', requireAuth, withAudit('EVIDENCE_VIEW', 'evidence'), asyncHandler(async () => {
  await resolveEvidenceAccess({ id: 'u1', role: 'INSPECTOR', policeStationId: 'ps-1' }, 'ev-1', 'VIEW');
}));
const server = serve([
  ['/api/cases/:caseId/cdr', cdrRouter],
  ['/api/cases/:id/money', moneyRouter],
  ['/api/memory', memoryRouter],
  ['/api', dlpRouter],
  ['/probe', probe],
]);
afterAll(() => server.close());

const call = (path: string, method = 'GET') => fetch(`${server.url}${path}`, { method });
beforeEach(() => {
  session = fakeSession({ id: 'u1', role: 'INSPECTOR', policeStationId: 'ps-1' });
  assignment = null;
  audits.length = 0;
});
/** The one entry written for a refusal. */
const only = () => {
  expect(audits).toHaveLength(1);
  expect(audits[0]).toMatchObject({ outcome: 'DENIED', userId: 'u1' });
  return audits[0]!;
};

describe('refused permissions are audited once', () => {
  it('records a case the caller cannot reach, on call records and money', async () => {
    expect((await call('/api/cases/case-1/cdr/numbers')).status).toBe(403);
    expect(only()).toMatchObject({ action: 'PERMISSION_DENIED', caseId: 'case-1', resourceType: 'cdr' });
    audits.length = 0;
    expect((await call('/api/cases/case-1/money/upi-graph')).status).toBe(403);
    expect(only()).toMatchObject({ caseId: 'case-1', resourceType: 'money' });
  });

  it('records a role that has no such right', async () => {
    session = fakeSession({ id: 'u1', role: 'ADMIN' });
    expect((await call('/api/cases/case-1/money/upi-graph')).status).toBe(403);
    expect(only()).toMatchObject({ caseId: 'case-1', resourceType: 'money' });
    audits.length = 0;
    expect((await call('/api/tripwires?stationId=s')).status).toBe(403);
    expect(only()).toMatchObject({ resourceType: 'tripwire' });
  });

  it('records a refusal made inside a handler', async () => {
    expect((await call('/api/devices/d1', 'DELETE')).status).toBe(403);
    expect(only()).toMatchObject({ action: 'PERMISSION_DENIED' });
  });

  it('records an attempt on another officer’s chat thread', async () => {
    expect((await call('/api/memory/threads/t1/messages')).status).toBe(404);
    expect(only()).toMatchObject({ resourceType: 'chat_thread', resourceId: 't1', caseId: 'case-1' });
  });

  it('does not record the same refusal a second time', async () => {
    expect((await call('/probe/evidence')).status).toBe(403);
    expect(only()).toMatchObject({ action: 'PERMISSION_DENIED', resourceType: 'evidence' });
  });
});
