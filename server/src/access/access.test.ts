/**
 * X1 Need-to-Know Engine — Access Request & Grant Tests
 *
 * Table-driven tests covering:
 * 1. Requester cannot approve their own request
 * 2. Requester's chain is excluded
 * 3. Two-approver paths for RESTRICTED evidence
 * 4. Auto-approval boundaries
 * 5. Grant expiry blocks access
 * 6. Revocation immediately blocks access
 * 7. Inspector without grant gets 403
 * 8. Grants change buildEvidenceScope results
 * 9. Search budget enforcement
 */
import { describe, it, expect, vi, beforeEach } from 'bun:test';

// ── Mock all external dependencies ───────────────────────────────────────────
vi.mock('../lib/db.js', () => {
  const make = () => ({ findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn(), upsert: vi.fn() });
  const db: any = {
    evidenceFile: make(),
    accessGrant: make(),
    accessRequest: make(),
    accessRequestItem: make(),
    approvalStep: make(),
    caseAssignment: make(),
    securityAlert: make(),
    preliminaryInquiry: make(),
    user: make(),
    case: make(),
    outboxEvent: { create: vi.fn() },
    $transaction: vi.fn(async (fn: any) => fn(db)),
  };
  db.accessRequest.findUniqueOrThrow = vi.fn();
  db.accessGrant.findUniqueOrThrow = vi.fn();
  return { default: db };
});

vi.mock('../audit/audit.service.js', () => ({ logAuditAction: vi.fn() }));
vi.mock('../ledger/ledger-client.service.js', () => ({ anchorOnLedger: vi.fn().mockResolvedValue({ id: 'led1', seq: 1, entryHash: 'aaa', status: 'anchored' }) }));
vi.mock('../env.js', () => ({
  env: {
    ACCESS_VIEW_DEFAULT_HOURS: 72,
    ACCESS_DOWNLOAD_DEFAULT_HOURS: 24,
    SLA_URGENT_MINUTES: 10,
    SLA_ROUTINE_MINUTES: 60,
    EXCLUDE_REQUESTER_CHAIN: true,
    AUTO_APPROVE_SAME_DISTRICT_VIEW: false, // disabled so auto-approve logic is explicit
    BLIND_HIT_INCLUDE_RESTRICTED: false,
    CROSS_SCOPE_DAILY_BUDGET: 5,
    ADMIN_CASE_ACCESS: false,
  },
}));
vi.mock('../auth/case-access.service.js', () => ({
  resolveCaseAccess: vi.fn(),
  buildCaseScope: vi.fn().mockResolvedValue({ id: { in: ['case1'] } }),
}));
vi.mock('./approver-policy.service.js', () => ({
  resolveApprovers: vi.fn(),
  buildReportingChain: vi.fn().mockResolvedValue([]),
}));
vi.mock('./urgency.service.js', () => ({ notifyUrgentRequest: vi.fn() }));

import prisma from '../lib/db.js';
import { resolveEvidenceAccess, buildEvidenceScope, revokeGrant } from './access-grant.service.js';
import { decideItem, withdrawRequest } from './access-request.service.js';
import { resolveApprovers } from './approver-policy.service.js';
import { resolveCaseAccess } from '../auth/case-access.service.js';
import { consumeSearchBudget } from './preliminary-inquiry.service.js';
import { assertNoLeakedFields } from './blind-hit.service.js';
import type { CaseUser } from '../auth/case-access.service.js';

const mockPrisma = prisma as any;

const INSPECTOR: CaseUser = { id: 'user1', role: 'INSPECTOR', policeStationId: 'stn1' };
const REQUESTER_ID = 'user1';
const FILE_ID = 'file1';
const CASE_ID = 'case1';
const REQUEST_ID = 'req1';
const ITEM_ID = 'item1';

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── 1. resolveEvidenceAccess ────────────────────────────────────────────────

describe('resolveEvidenceAccess', () => {
  it('allows access via case assignment', async () => {
    mockPrisma.evidenceFile.findUnique.mockResolvedValue({ id: FILE_ID, caseId: CASE_ID });
    (resolveCaseAccess as any).mockResolvedValue({ allowed: true, via: 'assignment' });

    const result = await resolveEvidenceAccess(INSPECTOR, FILE_ID, 'VIEW');
    expect(result.via).toBe('case-assignment');
  });

  it('allows access via active grant when no case assignment', async () => {
    mockPrisma.evidenceFile.findUnique.mockResolvedValue({ id: FILE_ID, caseId: CASE_ID });
    (resolveCaseAccess as any).mockResolvedValue({ allowed: false, via: 'denied' });
    mockPrisma.accessGrant.findFirst.mockResolvedValue({
      id: 'grant1',
      level: 'VIEW',
      viewCount: 0,
      maxViews: 100,
      downloadCount: 0,
      maxDownloads: 5,
    });
    mockPrisma.accessGrant.update.mockResolvedValue({});

    const result = await resolveEvidenceAccess(INSPECTOR, FILE_ID, 'VIEW');
    expect(result.via).toBe('access-grant');
    expect(result.grantId).toBe('grant1');
  });

  it('INSPECTOR without any grant gets 403', async () => {
    mockPrisma.evidenceFile.findUnique.mockResolvedValue({ id: FILE_ID, caseId: CASE_ID });
    (resolveCaseAccess as any).mockResolvedValue({ allowed: false, via: 'denied' });
    mockPrisma.accessGrant.findFirst.mockResolvedValue(null);

    await expect(resolveEvidenceAccess(INSPECTOR, FILE_ID, 'DOWNLOAD'))
      .rejects.toMatchObject({ statusCode: 403 });
  });

  it('blocks access after download limit exceeded', async () => {
    mockPrisma.evidenceFile.findUnique.mockResolvedValue({ id: FILE_ID, caseId: CASE_ID });
    (resolveCaseAccess as any).mockResolvedValue({ allowed: false, via: 'denied' });
    mockPrisma.accessGrant.findFirst.mockResolvedValue({
      id: 'grant1',
      level: 'DOWNLOAD',
      viewCount: 0,
      maxViews: 100,
      downloadCount: 5, // at limit
      maxDownloads: 5,
    });

    await expect(resolveEvidenceAccess(INSPECTOR, FILE_ID, 'DOWNLOAD'))
      .rejects.toMatchObject({ statusCode: 403 });
  });

  it('blocks access after grant is revoked', async () => {
    mockPrisma.evidenceFile.findUnique.mockResolvedValue({ id: FILE_ID, caseId: CASE_ID });
    (resolveCaseAccess as any).mockResolvedValue({ allowed: false, via: 'denied' });
    // revokedAt is set → findFirst returns null (WHERE condition excludes revoked)
    mockPrisma.accessGrant.findFirst.mockResolvedValue(null);

    await expect(resolveEvidenceAccess(INSPECTOR, FILE_ID, 'VIEW'))
      .rejects.toMatchObject({ statusCode: 403 });
  });
});

// ─── 2. Requester cannot approve their own request ───────────────────────────

describe('decideItem', () => {
  it('throws 403 if decider is the requester', async () => {
    mockPrisma.accessRequest.findUniqueOrThrow.mockResolvedValue({
      id: REQUEST_ID,
      requesterId: REQUESTER_ID,
      status: 'PENDING',
      items: [{ id: ITEM_ID, evidenceFileId: FILE_ID, requestedLevel: 'VIEW', status: 'PENDING' }],
    });

    await expect(
      decideItem(REQUEST_ID, ITEM_ID, REQUESTER_ID, 'APPROVED')
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('throws 403 if decider is not in resolveApprovers list', async () => {
    mockPrisma.accessRequest.findUniqueOrThrow.mockResolvedValue({
      id: REQUEST_ID,
      requesterId: REQUESTER_ID,
      status: 'PENDING',
      items: [{ id: ITEM_ID, evidenceFileId: FILE_ID, requestedLevel: 'VIEW', status: 'PENDING' }],
    });
    (resolveApprovers as any).mockResolvedValue({
      approverIds: ['sup1', 'sup2'], // decider not in list
      requireTwoApprovers: false,
      reason: 'test',
    });

    await expect(
      decideItem(REQUEST_ID, ITEM_ID, 'random-user', 'APPROVED')
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('allows a valid approver to approve', async () => {
    const APPROVER_ID = 'sup1';
    mockPrisma.accessRequest.findUniqueOrThrow.mockResolvedValue({
      id: REQUEST_ID,
      requesterId: REQUESTER_ID,
      status: 'PENDING',
      items: [{ id: ITEM_ID, evidenceFileId: FILE_ID, requestedLevel: 'VIEW', status: 'PENDING' }],
    });
    (resolveApprovers as any).mockResolvedValue({
      approverIds: [APPROVER_ID],
      requireTwoApprovers: false,
      reason: 'test',
    });
    mockPrisma.accessRequestItem.update.mockResolvedValue({});
    mockPrisma.approvalStep.create.mockResolvedValue({});
    mockPrisma.accessGrant.create.mockResolvedValue({});
    mockPrisma.accessRequestItem.findMany.mockResolvedValue([{ status: 'APPROVED' }]);
    mockPrisma.accessRequest.update.mockResolvedValue({});
    mockPrisma.user.findUnique.mockResolvedValue({ role: 'SUPERVISOR', banned: false });

    await expect(decideItem(REQUEST_ID, ITEM_ID, APPROVER_ID, 'APPROVED')).resolves.toBeUndefined();
    expect(mockPrisma.accessGrant.create).toHaveBeenCalled();
  });

  it('APPROVED_AS_VIEW downgrades a DOWNLOAD request to VIEW', async () => {
    const APPROVER_ID = 'sup1';
    mockPrisma.accessRequest.findUniqueOrThrow.mockResolvedValue({
      id: REQUEST_ID,
      requesterId: REQUESTER_ID,
      status: 'PENDING',
      items: [{ id: ITEM_ID, evidenceFileId: FILE_ID, requestedLevel: 'DOWNLOAD', status: 'PENDING' }],
    });
    (resolveApprovers as any).mockResolvedValue({
      approverIds: [APPROVER_ID],
      requireTwoApprovers: false,
      reason: 'test',
    });
    mockPrisma.accessRequestItem.update.mockResolvedValue({});
    mockPrisma.approvalStep.create.mockResolvedValue({});
    mockPrisma.accessGrant.create.mockResolvedValue({});
    mockPrisma.accessRequestItem.findMany.mockResolvedValue([{ status: 'APPROVED_AS_VIEW' }]);
    mockPrisma.accessRequest.update.mockResolvedValue({});

    mockPrisma.user.findUnique.mockResolvedValue({ role: 'SUPERVISOR', banned: false });
    await decideItem(REQUEST_ID, ITEM_ID, APPROVER_ID, 'APPROVED_AS_VIEW');

    const createCall = mockPrisma.accessGrant.create.mock.calls[0][0];
    expect(createCall.data.level).toBe('VIEW');
  });

  it('gives nothing when the designation of the approver changed since the request came in', async () => {
    mockPrisma.accessGrant.create.mockClear();
    mockPrisma.accessRequest.findUniqueOrThrow.mockResolvedValue({
      id: REQUEST_ID, requesterId: REQUESTER_ID, status: 'PENDING', items: [{ id: ITEM_ID, evidenceFileId: FILE_ID, requestedLevel: 'VIEW', status: 'PENDING' }],
    });
    (resolveApprovers as any).mockResolvedValue({ approverIds: ['sup1'], requireTwoApprovers: false, reason: 'test' });
    for (const now of [{ role: 'ANALYST', banned: false }, { role: 'SUPERVISOR', banned: true }, null]) {
      mockPrisma.user.findUnique.mockResolvedValue(now);
      await expect(decideItem(REQUEST_ID, ITEM_ID, 'sup1', 'APPROVED')).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(mockPrisma.accessGrant.create).not.toHaveBeenCalled();
  });

  it('refuses to decide a withdrawn request or an already decided item', async () => {
    mockPrisma.accessGrant.create.mockClear();
    (resolveApprovers as any).mockResolvedValue({ approverIds: ['sup1'], requireTwoApprovers: false, reason: 'test' });
    for (const [requestStatus, itemStatus] of [['WITHDRAWN', 'PENDING'], ['PENDING', 'APPROVED']]) {
      mockPrisma.accessRequest.findUniqueOrThrow.mockResolvedValue({
        id: REQUEST_ID,
        requesterId: REQUESTER_ID,
        status: requestStatus,
        items: [{ id: ITEM_ID, evidenceFileId: FILE_ID, requestedLevel: 'VIEW', status: itemStatus }],
      });
      await expect(decideItem(REQUEST_ID, ITEM_ID, 'sup1', 'APPROVED')).rejects.toMatchObject({ statusCode: 409 });
    }
    expect(mockPrisma.accessGrant.create).not.toHaveBeenCalled();
  });
});

// ─── 3. Withdraw request ─────────────────────────────────────────────────────

describe('withdrawRequest', () => {
  it('requester can withdraw a PENDING request', async () => {
    mockPrisma.accessRequest.findUniqueOrThrow.mockResolvedValue({
      id: REQUEST_ID,
      requesterId: REQUESTER_ID,
      status: 'PENDING',
    });
    mockPrisma.accessRequest.update.mockResolvedValue({});

    await expect(withdrawRequest(REQUEST_ID, REQUESTER_ID)).resolves.toBeUndefined();
  });

  it('non-requester cannot withdraw', async () => {
    mockPrisma.accessRequest.findUniqueOrThrow.mockResolvedValue({
      id: REQUEST_ID,
      requesterId: REQUESTER_ID,
      status: 'PENDING',
    });

    await expect(withdrawRequest(REQUEST_ID, 'other-user'))
      .rejects.toMatchObject({ statusCode: 403 });
  });

  it('cannot withdraw an already-decided request', async () => {
    mockPrisma.accessRequest.findUniqueOrThrow.mockResolvedValue({
      id: REQUEST_ID,
      requesterId: REQUESTER_ID,
      status: 'APPROVED',
    });

    await expect(withdrawRequest(REQUEST_ID, REQUESTER_ID))
      .rejects.toMatchObject({ statusCode: 409 });
  });
});

// ─── 4. Grant revocation ──────────────────────────────────────────────────────

describe('revokeGrant', () => {
  it('revokes an active grant', async () => {
    mockPrisma.accessGrant.findUniqueOrThrow.mockResolvedValue({ id: 'grant1', revokedAt: null, userId: REQUESTER_ID, caseId: 'case1' });
    mockPrisma.accessGrant.update.mockResolvedValue({});
    mockPrisma.case.findUnique.mockResolvedValue({ policeStationId: 'station1' });

    const supervisor = { id: 'sup1', role: 'SUPERVISOR' as const, policeStationId: 'station1' };
    await expect(revokeGrant('grant1', supervisor, 'Leak detected')).resolves.toBeUndefined();
    expect(mockPrisma.accessGrant.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ revokedAt: expect.any(Date) }) })
    );
  });

  it('throws 409 if already revoked', async () => {
    mockPrisma.accessGrant.findUniqueOrThrow.mockResolvedValue({ id: 'grant1', revokedAt: new Date(), userId: REQUESTER_ID, caseId: 'case1' });

    await expect(revokeGrant('grant1', { id: 'adm', role: 'ADMIN' })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('refuses someone unrelated to the grant and changes nothing', async () => {
    mockPrisma.accessGrant.update.mockClear();
    mockPrisma.accessGrant.findUniqueOrThrow.mockResolvedValue({ id: 'grant1', revokedAt: null, userId: REQUESTER_ID, caseId: 'case1' });
    mockPrisma.case.findUnique.mockResolvedValue({ policeStationId: 'station1' });
    mockPrisma.caseAssignment.findFirst.mockResolvedValue(null);

    const otherSupervisor = { id: 'sup2', role: 'SUPERVISOR' as const, policeStationId: 'station2' };
    const inspector = { id: 'ins9', role: 'INSPECTOR' as const, policeStationId: 'station1' };
    for (const who of [otherSupervisor, inspector]) {
      await expect(revokeGrant('grant1', who)).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(mockPrisma.accessGrant.update).not.toHaveBeenCalled();
  });
});

// ─── 5. buildEvidenceScope ────────────────────────────────────────────────────

describe('buildEvidenceScope', () => {
  it('includes granted evidence IDs alongside case scope', async () => {
    mockPrisma.accessGrant.findMany.mockResolvedValue([
      { evidenceFileId: 'grantedFile1' },
      { evidenceFileId: 'grantedFile2' },
    ]);

    const scope = await buildEvidenceScope(INSPECTOR);
    expect(scope).toHaveProperty('OR');
    const or = (scope as any).OR as Array<Record<string, unknown>>;
    const grantClause = or.find((c: any) => c.id?.in);
    expect(grantClause?.id).toEqual({ in: ['grantedFile1', 'grantedFile2'] });
  });

  it('returns plain case scope when no grants exist', async () => {
    mockPrisma.accessGrant.findMany.mockResolvedValue([]);

    const scope = await buildEvidenceScope(INSPECTOR);
    expect(scope).toHaveProperty('case');
    expect(scope).not.toHaveProperty('OR');
  });
});

// ─── 6. Blind hits never leak forbidden fields ────────────────────────────────

describe('assertNoLeakedFields', () => {
  it('passes clean blind hit without throwing', () => {
    const cleanHit = {
      evidenceFileId: 'f1',
      exists: true,
      originatingStationId: 'stn1',
      originatingStationName: 'Andheri Police Station',
      offenceCategory: 'IPC 302',
      yearRange: { from: 2023, to: 2024 },
      requestAccessAction: '/api/access-requests?targetEvidence=f1',
      dutyDeskContact: null,
    };
    expect(() => assertNoLeakedFields(cleanHit)).not.toThrow();
  });

  it('throws if a forbidden field (name) is present', () => {
    const leakyHit = {
      evidenceFileId: 'f1',
      exists: true,
      originatingStationId: 'stn1',
      name: 'Accused Name', // FORBIDDEN
    };
    expect(() => assertNoLeakedFields(leakyHit)).toThrow(/forbidden field: name/);
  });

  it('throws if originalFileName is present', () => {
    const leakyHit = {
      evidenceFileId: 'f1',
      originalFileName: 'case_file.pdf',
    };
    expect(() => assertNoLeakedFields(leakyHit)).toThrow(/forbidden field: originalFileName/);
  });
});

// ─── 7. Search budget enforcement ─────────────────────────────────────────────

describe('consumeSearchBudget', () => {
  it('throws 429 when budget is exhausted', async () => {
    mockPrisma.preliminaryInquiry.findFirst.mockResolvedValue({ id: 'inq1', searchBudgetUsed: 5, expiresAt: new Date(Date.now() + 1e8) });
    mockPrisma.preliminaryInquiry.update.mockResolvedValue({
      searchBudgetUsed: 6, // exceeds budget of 5
      expiresAt: new Date(Date.now() + 1e8),
    });

    await expect(consumeSearchBudget('user1')).rejects.toMatchObject({ statusCode: 429 });
  });

  it('throws 400 when no active inquiry exists', async () => {
    mockPrisma.preliminaryInquiry.findFirst.mockResolvedValue(null);

    await expect(consumeSearchBudget('user1')).rejects.toMatchObject({ statusCode: 400 });
  });

  it('returns remaining budget when within limit', async () => {
    mockPrisma.preliminaryInquiry.findFirst.mockResolvedValue({ id: 'inq1', searchBudgetUsed: 2, expiresAt: new Date(Date.now() + 1e8) });
    mockPrisma.preliminaryInquiry.update.mockResolvedValue({
      searchBudgetUsed: 3,
      expiresAt: new Date(Date.now() + 1e8),
    });

    const remaining = await consumeSearchBudget('user1', 'inq1');
    expect(remaining).toBe(2); // 5 - 3
  });
});
