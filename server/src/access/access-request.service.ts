/**
 * X1 Access Request Service.
 *
 * Manages the full lifecycle of access requests:
 * create → review → per-item decide → grant
 *
 * Design invariants:
 * - Requester CANNOT approve their own request (enforced before decideItem)
 * - Auto-approval only for VIEW of ROUTINE evidence in the same station
 * - Where the approver policy asks for two people, nothing opens until both have approved
 * - All decisions are anchored on the ledger
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { env } from '../env.js';
import { logAuditAction } from '../audit/audit.service.js';
import { anchorOnLedger } from '../ledger/ledger-client.service.js';
import { resolveApprovers } from './approver-policy.service.js';
import { memberOf } from '../auth/case-member.js';
import { assertMayStill, assertNotOwnWork } from '../auth/own-work.js';
import { STATION_LEADS } from '../auth/policy/index.js';
import type { CaseUser } from '../auth/case-access.service.js';
import crypto from 'node:crypto';
import type { PurposeCode, Urgency } from '../generated/prisma/client.js';

export interface CreateRequestInput {
  requesterId: string;
  linkedCaseId: string;
  purposeCode: PurposeCode;
  justification: string;
  urgency: Urgency;
  items: Array<{ evidenceFileId: string; requestedLevel: 'VIEW' | 'DOWNLOAD' }>;
}

/** Create an idempotent access request. */
export async function createAccessRequest(input: CreateRequestInput): Promise<{ id: string; slaDueAt: Date }> {
  // Verify requester is assigned to linkedCaseId
  const assignment = await prisma.caseAssignment.findFirst({
    where: { caseId: input.linkedCaseId, ...memberOf(input.requesterId) },
  });
  if (!assignment) {
    throw AppError.forbidden(403, 'You must be assigned to the linked case to submit an access request.');
  }

  const slaMins = input.urgency === 'URGENT' ? env.SLA_URGENT_MINUTES : env.SLA_ROUTINE_MINUTES;
  const slaDueAt = new Date(Date.now() + slaMins * 60 * 1000);

  const request = await prisma.accessRequest.create({
    data: {
      requesterId: input.requesterId,
      linkedCaseId: input.linkedCaseId,
      purposeCode: input.purposeCode,
      justification: input.justification,
      urgency: input.urgency,
      slaDueAt,
      items: {
        create: input.items.map(item => ({
          evidenceFileId: item.evidenceFileId,
          requestedLevel: item.requestedLevel,
        })),
      },
    },
    include: { items: true },
  });

  await logAuditAction({
    userId: input.requesterId,
    action: 'ACCESS_REQUESTED',
    resourceType: 'access_request',
    resourceId: request.id,
    metadata: {
      linkedCaseId: input.linkedCaseId,
      purposeCode: input.purposeCode,
      urgency: input.urgency,
      itemCount: request.items.length,
    },
  });

  // Check auto-approval eligibility
  if (input.urgency === 'ROUTINE' && env.AUTO_APPROVE_SAME_DISTRICT_VIEW) {
    await tryAutoApprove(request.id, input.requesterId, request.items);
  }

  // Dispatch urgency notifications for URGENT requests
  if (input.urgency === 'URGENT') {
    void dispatchUrgencyNotification(request.id);
  }

  return { id: request.id, slaDueAt };
}

/** Open the file to the requester for the usual time. */
function grantFor(userId: string, evidenceFileId: string, level: 'VIEW' | 'DOWNLOAD', requestItemId: string) {
  const hours = level === 'DOWNLOAD' ? env.ACCESS_DOWNLOAD_DEFAULT_HOURS : env.ACCESS_VIEW_DEFAULT_HOURS;
  return {
    userId,
    evidenceFileId,
    level,
    expiresAt: new Date(Date.now() + hours * 60 * 60 * 1000),
    requestItemId,
  };
}

function anchorDecision(requestId: string, itemId: string, deciderId: string, decision: string): void {
  const payloadHash = crypto
    .createHash('sha256')
    .update(`${requestId}:${itemId}:${deciderId}:${decision}:${Date.now()}`)
    .digest('hex');

  void anchorOnLedger({
    type: 'ACCESS_DECISION',
    resourceType: 'access_request_item',
    resourceId: itemId,
    payloadHash,
    idempotencyKey: `access-decision-${itemId}-${deciderId}-${decision}`,
  });
}

/**
 * Auto-approve VIEW items of ROUTINE files held by the requester's own station.
 * Never where two approvers are needed; the case owner is always told.
 */
async function tryAutoApprove(
  requestId: string,
  requesterId: string,
  items: Array<{ id: string; evidenceFileId: string; requestedLevel: string }>,
): Promise<void> {
  const request = await prisma.accessRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: { linkedCase: { select: { policeStationId: true } } },
  });
  const stationId = request.linkedCase.policeStationId;
  if (!stationId) return;

  const { perItem } = await resolveApprovers(requestId);
  let approved = 0;

  for (const item of items) {
    if (item.requestedLevel !== 'VIEW' || perItem?.[item.id]?.requireTwoApprovers !== false) continue;

    const file = await prisma.evidenceFile.findUnique({
      where: { id: item.evidenceFileId },
      select: { caseId: true, case: { select: { classification: true, policeStationId: true } } },
    });
    if (file?.case?.classification !== 'ROUTINE' || file.case.policeStationId !== stationId) continue;

    await prisma.$transaction(async tx => {
      await tx.accessRequestItem.update({
        where: { id: item.id },
        data: {
          status: 'APPROVED',
          decisionReason: 'Auto-approved: same-station ROUTINE VIEW request',
          decidedAt: new Date(),
        },
      });
      await tx.accessGrant.create({ data: grantFor(requesterId, item.evidenceFileId, 'VIEW', item.id) });

      const owners = await tx.caseAssignment.findMany({
        where: { caseId: file.caseId, role: 'OWNER', revokedAt: null },
        select: { userId: true },
      });
      for (const owner of owners) {
        await tx.outboxEvent.create({
          data: {
            topic: 'access.auto-approved.notification',
            payload: { requestId, itemId: item.id, recipientId: owner.userId, requesterId },
          },
        });
      }
    });

    anchorDecision(requestId, item.id, 'auto', 'APPROVED');
    await logAuditAction({
      userId: requesterId,
      action: 'ACCESS_DECIDED',
      resourceType: 'access_request_item',
      resourceId: item.id,
      metadata: { requestId, decision: 'APPROVED', automatic: true },
    });
    approved += 1;
  }

  if (approved > 0) await updateRequestStatus(requestId);
}

type Decision = 'APPROVED' | 'APPROVED_AS_VIEW' | 'DENIED' | 'INFO_REQUESTED';

const OPEN_ITEM: Array<'PENDING' | 'INFO_REQUESTED'> = ['PENDING', 'INFO_REQUESTED'];

/**
 * Decide on a single item. Enforces:
 * - Approver ≠ requester
 * - Approver is in the resolved approver set for that file
 * - Two different approvers, one a supervisor, where the policy asks for two
 * - MFA must have been verified (step-up, handled in route middleware)
 *
 * Returns `awaitingSecondApproval` when the approval was recorded but nothing opened yet.
 */
export async function decideItem(
  requestId: string,
  itemId: string,
  deciderId: string,
  decision: Decision,
  reason?: string,
  mfaVerifiedAt?: Date | null,
): Promise<{ awaitingSecondApproval: true } | undefined> {
  const request = await prisma.accessRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: { items: { where: { id: itemId } } },
  });

  assertNotOwnWork(deciderId, [request.requesterId], 'The requester cannot approve their own request.');

  const item = request.items[0];
  if (!item) {
    throw AppError.notFound(404, `Item ${itemId} not found in request ${requestId}`);
  }

  // A withdrawn or closed request, or an item already decided, cannot be decided (again).
  if (!['PENDING', 'IN_REVIEW'].includes(request.status)) {
    throw AppError.conflict(409, 'This request is no longer open.');
  }
  if (!['PENDING', 'INFO_REQUESTED'].includes(item.status)) {
    throw AppError.conflict(409, 'This item has already been decided.');
  }

  const resolution = await resolveApprovers(requestId);
  const rule = resolution.perItem?.[itemId] ?? resolution;
  if (!rule.approverIds.includes(deciderId)) {
    throw AppError.forbidden(403, 'You are not an eligible approver for this request.');
  }

  const approving = decision === 'APPROVED' || decision === 'APPROVED_AS_VIEW';

  const waiting = await prisma.$transaction(async tx => {
    // Writing the row first locks it, so two approvers acting at once are counted in turn.
    await tx.accessRequestItem
      .update({ where: { id: itemId, status: { in: OPEN_ITEM } }, data: { status: 'PENDING' } })
      .catch((error: { code?: string }) => {
        if (error.code === 'P2025') throw AppError.conflict(409, 'This item has already been decided.');
        throw error;
      });
    await assertMayStill(tx, deciderId, 'accessRequest', 'write');

    let viewOnly = decision === 'APPROVED_AS_VIEW';
    let secondNeeded = false;

    if (approving && rule.requireTwoApprovers) {
      const earlier = await tx.approvalStep.findMany({
        where: {
          itemId,
          decision: { in: ['APPROVED', 'APPROVED_AS_VIEW'] },
          approverId: { in: rule.approverIds },
        },
        select: { approverId: true, decision: true },
      });
      if (earlier.some(step => step.approverId === deciderId)) {
        throw AppError.conflict(409, 'You have already approved this file. A different person has to approve it too.');
      }
      if (earlier.length === 0) {
        secondNeeded = true;
      } else {
        const supervisors = await tx.user.count({
          where: { id: { in: [deciderId, ...earlier.map(step => step.approverId)] }, role: { in: STATION_LEADS } },
        });
        if (supervisors === 0) {
          throw AppError.forbidden(403, 'One of the two approvals has to come from a supervisor or the station head.');
        }
        viewOnly ||= earlier.some(step => step.decision === 'APPROVED_AS_VIEW');
      }
    }

    await tx.approvalStep.create({
      data: { requestId, itemId, approverId: deciderId, decision, at: new Date(), note: reason, mfaVerifiedAt },
    });
    if (secondNeeded) return true;

    await tx.accessRequestItem.update({
      where: { id: itemId },
      data: {
        status: approving && viewOnly ? 'APPROVED_AS_VIEW' : decision,
        decidedById: deciderId,
        decisionReason: reason,
        decidedAt: new Date(),
      },
    });

    if (approving) {
      const level = viewOnly ? 'VIEW' : (item.requestedLevel as 'VIEW' | 'DOWNLOAD');
      await tx.accessGrant.create({ data: grantFor(request.requesterId, item.evidenceFileId, level, itemId) });
    }
    return false;
  });

  anchorDecision(requestId, itemId, deciderId, decision);

  await logAuditAction({
    userId: deciderId,
    action: 'ACCESS_DECIDED',
    resourceType: 'access_request_item',
    resourceId: itemId,
    metadata: { requestId, decision, reason, awaitingSecondApproval: waiting },
  });

  // Update overall request status
  await updateRequestStatus(requestId);
  return waiting ? { awaitingSecondApproval: true } : undefined;
}

async function updateRequestStatus(requestId: string): Promise<void> {
  const items = await prisma.accessRequestItem.findMany({
    where: { requestId },
    select: { status: true },
  });

  const all = items.length;
  const pending = items.filter(i => i.status === 'PENDING' || i.status === 'INFO_REQUESTED').length;
  const approved = items.filter(i => i.status === 'APPROVED' || i.status === 'APPROVED_AS_VIEW').length;
  const denied = items.filter(i => i.status === 'DENIED').length;

  let status: string;
  if (pending > 0) {
    status = 'IN_REVIEW';
  } else if (approved === all) {
    status = 'APPROVED';
  } else if (denied === all) {
    status = 'DENIED';
  } else {
    status = 'PARTIALLY_APPROVED';
  }

  await prisma.accessRequest.update({
    where: { id: requestId },
    data: { status: status as any, decidedAt: pending === 0 ? new Date() : null },
  });
}

/** Withdraw a pending request (only the requester can withdraw). */
export async function withdrawRequest(requestId: string, requesterId: string): Promise<void> {
  const request = await prisma.accessRequest.findUniqueOrThrow({ where: { id: requestId } });

  if (request.requesterId !== requesterId) {
    throw AppError.forbidden(403, 'Only the requester can withdraw a request.');
  }
  if (!['PENDING', 'IN_REVIEW'].includes(request.status)) {
    throw AppError.conflict(409, 'Cannot withdraw a request that is already decided.');
  }

  await prisma.accessRequest.update({
    where: { id: requestId },
    data: { status: 'WITHDRAWN' },
  });
}

/** Fire-and-forget urgency notification stub (real implementation in urgency.service.ts). */
async function dispatchUrgencyNotification(requestId: string): Promise<void> {
  const { notifyUrgentRequest } = await import('./urgency.service.js');
  await notifyUrgentRequest(requestId);
}
