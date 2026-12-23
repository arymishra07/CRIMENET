/** Viewing and taking a copy are different rights. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';

let assignmentRole: 'OWNER' | 'VIEWER' | null = null;
let emergency = false;
let classification: 'ROUTINE' | 'SENSITIVE' | 'RESTRICTED' = 'ROUTINE';
let approved = false;

mock.module('../src/lib/db.js', () => ({
  default: {
    evidenceFile: { findUnique: async () => ({ id: 'ev-1', caseId: 'case-1' }) },
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification }) },
    caseAssignment: { findFirst: async () => (assignmentRole ? { role: assignmentRole } : null) },
    breakGlassGrant: { findFirst: async () => (emergency ? { id: 'bg-1', expiresAt: new Date(Date.now() + 60_000) } : null) },
    accessGrant: {
      findFirst: async () => (approved ? { id: 'grant-1', downloadCount: 0, maxDownloads: 1, viewCount: 0, maxViews: 5 } : null),
      update: async () => ({}),
    },
  },
}));
const record = async () => {};
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));

const { resolveEvidenceAccess } = await import('../src/access/access-grant.service.js');
const user = { id: 'insp-1', role: 'INSPECTOR' as const, policeStationId: 'ps-1' };

beforeEach(() => {
  assignmentRole = null;
  emergency = false;
  classification = 'ROUTINE';
  approved = false;
});

describe('evidence access', () => {
  it('lets an owner view and download', async () => {
    assignmentRole = 'OWNER';
    expect((await resolveEvidenceAccess(user, 'ev-1', 'VIEW')).allowed).toBeTrue();
    expect((await resolveEvidenceAccess(user, 'ev-1', 'DOWNLOAD')).allowed).toBeTrue();
  });

  it('lets a viewer assignment view but not download', async () => {
    assignmentRole = 'VIEWER';
    expect((await resolveEvidenceAccess(user, 'ev-1', 'VIEW')).allowed).toBeTrue();
    await expect(resolveEvidenceAccess(user, 'ev-1', 'DOWNLOAD')).rejects.toMatchObject({ statusCode: 403 });
  });

  for (const level of ['SENSITIVE', 'RESTRICTED'] as const) {
    it(`does not let case assignment alone download ${level} evidence`, async () => {
      classification = level;
      assignmentRole = 'OWNER';
      expect((await resolveEvidenceAccess(user, 'ev-1', 'VIEW')).allowed).toBeTrue();
      await expect(resolveEvidenceAccess(user, 'ev-1', 'DOWNLOAD')).rejects.toMatchObject({ statusCode: 403 });
      approved = true;
      expect(await resolveEvidenceAccess(user, 'ev-1', 'DOWNLOAD')).toMatchObject({ via: 'access-grant', grantId: 'grant-1' });
    });
  }

  it('lets emergency access view but not download', async () => {
    emergency = true;
    expect(await resolveEvidenceAccess(user, 'ev-1', 'VIEW')).toMatchObject({ allowed: true, via: 'break-glass' });
    await expect(resolveEvidenceAccess(user, 'ev-1', 'DOWNLOAD')).rejects.toMatchObject({ statusCode: 403 });
  });
});
