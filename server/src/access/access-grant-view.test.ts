import { beforeEach, describe, expect, it, mock } from 'bun:test';

const update = mock(async (_args: unknown) => ({}));
mock.module('../lib/db.js', () => ({
  default: {
    evidenceFile: { findUnique: async () => ({ id: 'f1', caseId: 'other' }) },
    accessGrant: { findFirst: async () => ({ id: 'g1', viewCount: 1, maxViews: 2 }), update },
  },
}));
mock.module('../audit/audit.service.js', () => ({ logAuditAction: async () => undefined }));
mock.module('../auth/case-access.service.js', () => ({
  resolveCaseAccess: async () => ({ allowed: false }),
  buildCaseScope: async () => ({}),
}));
mock.module('../env.js', () => ({ env: {} }));

const { resolveEvidenceAccess } = await import('./access-grant.service.js');
const officer = { id: 'u1', role: 'INSPECTOR' as const, policeStationId: 'ps-1' };

beforeEach(() => update.mockClear());

describe('views under a grant', () => {
  it('counts one when the file is shown', async () => {
    expect((await resolveEvidenceAccess(officer, 'f1', 'VIEW')).via).toBe('access-grant');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('counts none for a request that shows nothing of the file', async () => {
    expect((await resolveEvidenceAccess(officer, 'f1', 'VIEW', { spendView: false })).via).toBe('access-grant');
    expect(update).not.toHaveBeenCalled();
  });
});
