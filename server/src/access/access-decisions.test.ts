/**
 * Two approvals before anything opens, and what auto-approval may do on its own.
 */
import { describe, it, expect, vi, beforeEach } from 'bun:test';

vi.mock('../env.js', () => ({
  env: {
    ACCESS_VIEW_DEFAULT_HOURS: 72,
    ACCESS_DOWNLOAD_DEFAULT_HOURS: 24,
    SLA_URGENT_MINUTES: 10,
    SLA_ROUTINE_MINUTES: 60,
    AUTO_APPROVE_SAME_DISTRICT_VIEW: true,
  },
}));
vi.mock('../lib/db.js', () => {
  const db: any = {
    accessRequest: { findUniqueOrThrow: vi.fn(), create: vi.fn(), update: vi.fn() },
    accessRequestItem: { update: vi.fn(), findMany: vi.fn() },
    approvalStep: { findMany: vi.fn(), create: vi.fn() },
    accessGrant: { create: vi.fn() },
    caseAssignment: { findFirst: vi.fn(), findMany: vi.fn() },
    evidenceFile: { findUnique: vi.fn() },
    outboxEvent: { create: vi.fn() },
    user: { count: vi.fn(), findUnique: vi.fn() },
    $transaction: vi.fn(async (fn: any) => fn(db)),
  };
  return { default: db };
});
vi.mock('../audit/audit.service.js', () => ({ logAuditAction: vi.fn() }));
vi.mock('../ledger/ledger-client.service.js', () => ({ anchorOnLedger: vi.fn() }));
vi.mock('./approver-policy.service.js', () => ({ resolveApprovers: vi.fn() }));
vi.mock('./urgency.service.js', () => ({ notifyUrgentRequest: vi.fn() }));

import prisma from '../lib/db.js';
import { resolveApprovers } from './approver-policy.service.js';
import { createAccessRequest, decideItem } from './access-request.service.js';

const db = prisma as any;
const resolve = resolveApprovers as any;
const approvers = { approverIds: ['one', 'two'], requireTwoApprovers: true, reason: 'x' };

beforeEach(() => {
  vi.clearAllMocks();
  db.accessRequest.findUniqueOrThrow.mockResolvedValue({
    id: 'r',
    requesterId: 'req',
    status: 'PENDING',
    items: [{ id: 'i', evidenceFileId: 'f', requestedLevel: 'DOWNLOAD', status: 'PENDING' }],
  });
  db.accessRequestItem.update.mockResolvedValue({});
  db.accessRequestItem.findMany.mockResolvedValue([{ status: 'PENDING' }]);
  db.user.count.mockResolvedValue(1);
  db.user.findUnique.mockResolvedValue({ role: 'SUPERVISOR', banned: false });
  resolve.mockResolvedValue(approvers);
});

describe('decideItem with two approvers', () => {
  it('records the first approval and opens nothing', async () => {
    db.approvalStep.findMany.mockResolvedValue([]);

    expect(await decideItem('r', 'i', 'one', 'APPROVED')).toEqual({ awaitingSecondApproval: true });

    expect(db.approvalStep.create.mock.calls[0][0].data).toMatchObject({ itemId: 'i', approverId: 'one' });
    expect(db.accessGrant.create).not.toHaveBeenCalled();
    expect(db.accessRequestItem.update.mock.calls.map((c: any) => c[0].data.status)).toEqual(['PENDING']);
    expect(db.accessRequest.update.mock.calls[0][0].data.status).toBe('IN_REVIEW');
  });

  it('refuses the same person twice', async () => {
    db.approvalStep.findMany.mockResolvedValue([{ approverId: 'one', decision: 'APPROVED' }]);

    await expect(decideItem('r', 'i', 'one', 'APPROVED')).rejects.toMatchObject({ statusCode: 409 });
    expect(db.accessGrant.create).not.toHaveBeenCalled();
  });

  it('opens the file on the second approval, at the narrower of the two levels', async () => {
    db.approvalStep.findMany.mockResolvedValue([{ approverId: 'one', decision: 'APPROVED_AS_VIEW' }]);

    expect(await decideItem('r', 'i', 'two', 'APPROVED')).toBeUndefined();
    expect(db.accessGrant.create.mock.calls[0][0].data).toMatchObject({ userId: 'req', level: 'VIEW' });
  });

  it('wants a supervisor among the two', async () => {
    db.approvalStep.findMany.mockResolvedValue([{ approverId: 'one', decision: 'APPROVED' }]);
    db.user.count.mockResolvedValue(0);

    await expect(decideItem('r', 'i', 'two', 'APPROVED')).rejects.toMatchObject({ statusCode: 403 });
    expect(db.accessGrant.create).not.toHaveBeenCalled();
  });

  it('lets one person deny', async () => {
    expect(await decideItem('r', 'i', 'one', 'DENIED', 'not needed')).toBeUndefined();
    expect(db.accessRequestItem.update.mock.calls.at(-1)[0].data.status).toBe('DENIED');
    expect(db.accessGrant.create).not.toHaveBeenCalled();
  });
});

describe('auto-approval', () => {
  const create = () =>
    createAccessRequest({
      requesterId: 'req',
      linkedCaseId: 'linked',
      purposeCode: 'ACTIVE_INVESTIGATION',
      justification: 'Needed for the linked investigation.',
      urgency: 'ROUTINE',
      items: [{ evidenceFileId: 'f', requestedLevel: 'VIEW' }],
    });

  beforeEach(() => {
    db.caseAssignment.findFirst.mockResolvedValue({ id: 'a' });
    db.caseAssignment.findMany.mockResolvedValue([{ userId: 'owner' }]);
    db.accessRequest.create.mockResolvedValue({ id: 'r', items: [{ id: 'i', evidenceFileId: 'f', requestedLevel: 'VIEW' }] });
    db.accessRequest.findUniqueOrThrow.mockResolvedValue({ linkedCase: { policeStationId: 'A' } });
    db.evidenceFile.findUnique.mockResolvedValue({
      caseId: 'owning',
      case: { classification: 'ROUTINE', policeStationId: 'A' },
    });
    db.accessRequestItem.findMany.mockResolvedValue([{ status: 'APPROVED' }]);
  });

  it('really opens the file, closes the request and tells the owner', async () => {
    resolve.mockResolvedValue({ ...approvers, perItem: { i: { approverIds: ['owner'], requireTwoApprovers: false } } });
    await create();

    expect(db.accessGrant.create.mock.calls[0][0].data).toMatchObject({ userId: 'req', level: 'VIEW', requestItemId: 'i' });
    expect(db.accessRequest.update.mock.calls[0][0].data.status).toBe('APPROVED');
    expect(db.outboxEvent.create.mock.calls[0][0].data.payload.recipientId).toBe('owner');
  });

  it('does nothing on its own where two people are needed', async () => {
    resolve.mockResolvedValue({ ...approvers, perItem: { i: { approverIds: ['one', 'two'], requireTwoApprovers: true } } });
    await create();

    expect(db.accessGrant.create).not.toHaveBeenCalled();
    expect(db.accessRequestItem.update).not.toHaveBeenCalled();
  });
});
