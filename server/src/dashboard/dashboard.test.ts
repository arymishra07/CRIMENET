import { beforeEach, describe, expect, it, mock } from 'bun:test';

const wheres: Record<string, any> = {};
const inbox: any[] = [];

mock.module('../access/access-view.service.js', () => ({ listAccessRequests: async () => inbox }));
mock.module('../lib/db.js', () => ({
  default: {
    caseAssignment: { findMany: async () => [{ caseId: 'case-mine' }] },
    breakGlassGrant: { findMany: async () => [] },
    case: {
      count: async ({ where }: any) => ((wheres.count = where), 1),
      findMany: async () => [{
        id: 'case-mine', firNumber: '7', firYear: 2026, offenseType: 'THEFT', updatedAt: new Date(),
        policeStation: { name: 'Sample station' }, _count: { evidenceFiles: 2 },
      }],
    },
    evidenceFile: {
      groupBy: async ({ by, where }: any) => by[0] === 'caseId'
        ? ((wheres.firs = where), [{ caseId: 'case-mine', _count: { _all: 1 } }])
        : ((wheres.files = where), [{ processingStatus: 'FAILED', _count: { _all: 3 } }]),
    },
    accessRequest: { findMany: async ({ where }: any) => ((wheres.mine = where), []) },
    securityAlert: { groupBy: async () => [{ severity: 'CRITICAL', _count: { _all: 2 } }] },
    auditLog: { count: async ({ where }: any) => (where.action === 'TRIPWIRE_HIT' ? 4 : 1) },
    user: { count: async ({ where }: any = {}) => (where?.twoFactorEnabled ? 5 : 100) },
    invitedUser: { count: async () => 6 },
  },
}));

const { getHomeSummary } = await import('./dashboard.service.js');
const { EVIDENCE_FILES, FIR_FILES } = await import('../evidence/what-file-is.js');
const user = (role: string) => ({ id: 'u-1', role: role as any, policeStationId: 'station-1' });

describe('home screen summary', () => {
  beforeEach(() => {
    inbox.length = 0;
    for (const key of Object.keys(wheres)) delete wheres[key];
  });

  it('counts an officer\'s cases and files only inside their own assignments', async () => {
    const summary = await getHomeSummary(user('INSPECTOR'));
    expect(wheres.count.AND[0]).toEqual({ id: { in: ['case-mine'] } });
    expect(wheres.files).toEqual({ case: { id: { in: ['case-mine'] } }, ...EVIDENCE_FILES });
    expect(wheres.firs).toEqual({ caseId: { in: ['case-mine'] }, ...FIR_FILES });
    expect(wheres.mine.requesterId).toBe('u-1');
    expect(summary.cases?.items[0]).toMatchObject({ number: '7/2026', files: 2, firs: 1 });
    expect(summary.files).toEqual({ processing: 0, needsReview: 0, failed: 3 });
    expect(summary.security).toBeNull();
    expect(summary.accounts).toBeNull();
  });

  it('lists what the approver policy says this person may decide', async () => {
    inbox.push({
      id: 'req-1', requester: { name: 'Asking Officer' }, purposeCode: 'COURT', urgency: 'URGENT',
      linkedCase: { firNumber: '9', firYear: 2026 }, slaDueAt: '2026-01-02T00:00:00.000Z',
    });
    const summary = await getHomeSummary(user('SUPERVISOR'));
    expect(summary.toDecide).toEqual([{
      id: 'req-1', requester: 'Asking Officer', purpose: 'COURT', caseNumber: '9/2026',
      urgency: 'URGENT', dueAt: '2026-01-02T00:00:00.000Z',
    }]);
  });

  it('gives the auditor security counts and no case content', async () => {
    const summary = await getHomeSummary(user('AUDIT_LOGGER'));
    expect(summary.security).toEqual({ openAlerts: [{ severity: 'CRITICAL', count: 2 }], tripwireHits: 4, emergencyAccess: 1 });
    expect(summary.cases).toBeNull();
    expect(summary.files).toBeNull();
    expect(summary.toDecide).toBeNull();
  });

  it('gives the administrator account counts and no case content', async () => {
    const summary = await getHomeSummary(user('ADMIN'));
    expect(summary.accounts).toEqual({ users: 100, pendingInvites: 6, withTwoStep: 5 });
    expect(summary.cases).toBeNull();
    expect(summary.security).toBeNull();
  });
});
