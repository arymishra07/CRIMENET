/**
 * Court-ordered erasure: the request, its two approvals, and how it ends. Carrying it out is switched off.
 *
 * The first version removed the stored files, the graph and the vectors before the database step that could
 * still fail, checked no legal hold and could not go on after a failure. There is no setting that turns
 * execution on. What exists is a rehearsal on made-up amounts, see erasure/rehearsal.ts.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { ErasureStatus } from '../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import { requireCaseAccess } from '../auth/case-access.service.js';
import { assertMayStill, assertNotOwnWork } from '../auth/own-work.js';
import { leadsStation } from '../auth/policy/index.js';
import type { SessionUser } from '../auth/session-user.js';
import { AWAITS_APPROVAL, CHANGED, CLOSED, note, refuseStep } from './erasure/state.js';

/** Sent with every request, so that nobody reads "approved" as "deleted". */
const withExecution = <T extends object>(request: T) => ({ ...request, execution: 'SUSPENDED' as const });

export async function requestErasure(caseId: string, requesterId: string, reason: string) {
  if (!(await prisma.case.findUnique({ where: { id: caseId }, select: { id: true } }))) throw AppError.notFound(404, 'There is no case with this id.');
  const request = await prisma.erasureRequest.create({
    data: {
      caseId,
      requesterId,
      reason,
      status: ErasureStatus.PENDING,
    }
  });
  await note(request, requesterId, 'request');
  return withExecution(request);
}

/** A supervisor or station head who answers for the case the request is stored with, and an administrator. */
async function approverColumn(approver: SessionUser, caseId: string): Promise<'supervisorId' | 'adminId'> {
  if (approver.role === 'ADMIN') return 'adminId';
  if (!leadsStation(approver.role)) throw AppError.forbidden(403, 'Only SUPERVISOR, STATION_HEAD and ADMIN can approve erasures');
  await requireCaseAccess(approver, caseId, 'approve');
  return 'supervisorId';
}

/** Two approvals from two people, neither of whom asked for the erasure. */
export async function approveErasure(requestId: string, approver: SessionUser) {
  // Another approval may come in between reading and writing. Then it is read again and counted.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const req = await prisma.erasureRequest.findUniqueOrThrow({ where: { id: requestId } });
    const column = await approverColumn(approver, req.caseId);
    const other = column === 'supervisorId' ? req.adminId : req.supervisorId;
    if (CLOSED.includes(req.status)) throw AppError.badRequest(400, `Erasure request is already ${req.status}`);
    assertNotOwnWork(approver.id, [req.requesterId], 'You asked for this erasure, so somebody else has to approve it');
    assertNotOwnWork(approver.id, [other], 'The two approvals must come from different people');
    await assertMayStill(prisma, approver.id, 'erasure', 'approve');
    if (req[column] || !AWAITS_APPROVAL.includes(req.status)) throw AppError.conflict(409, 'This approval has been given already');

    const held = (await prisma.case.findUnique({ where: { id: req.caseId }, select: { legalHold: true } }))?.legalHold;
    const status = held ? ErasureStatus.ON_HOLD : other ? ErasureStatus.APPROVED_FULL : ErasureStatus.APPROVED_PARTIAL;
    const given = held ? {} : { [column]: approver.id, [column === 'supervisorId' ? 'supervisorAt' : 'adminAt']: new Date() };
    // The other column is part of the condition: a request on hold can get both approvals without a change of state.
    const { count } = await prisma.erasureRequest.updateMany({
      where: { id: requestId, status: req.status, supervisorId: req.supervisorId, adminId: req.adminId },
      data: { ...given, status },
    });
    if (count !== 1) continue;
    if (held) return refuseStep('HELD', req, approver.id);
    await note(req, approver.id, 'approval', { as: approver.role });
    return withExecution(await prisma.erasureRequest.findUniqueOrThrow({ where: { id: requestId } }));
  }
  throw AppError.conflict(409, CHANGED);
}

/** Ends a request. A rehearsal that is running loses its hold on it and stops at its next step. */
async function close(requestId: string, userId: string, status: 'REJECTED' | 'WITHDRAWN', reason: string) {
  const { count } = await prisma.erasureRequest.updateMany({
    where: { id: requestId, status: { notIn: [...CLOSED] } },
    data: { status, closedById: userId, closedAt: new Date(), closeReason: reason, fence: { increment: 1 }, leaseUntil: null },
  });
  const request = await prisma.erasureRequest.findUniqueOrThrow({ where: { id: requestId } });
  if (count !== 1) throw AppError.conflict(409, `Erasure request is already ${request.status}`);
  await note(request, userId, status === 'REJECTED' ? 'refusal' : 'withdrawal');
}

/** Whoever could approve it can refuse it, also after an approval. */
export async function refuseErasure(requestId: string, approver: SessionUser, reason: string): Promise<void> {
  const request = await prisma.erasureRequest.findUniqueOrThrow({ where: { id: requestId } });
  await approverColumn(approver, request.caseId);
  assertNotOwnWork(approver.id, [request.requesterId], 'You asked for this erasure. Withdraw it instead');
  await close(requestId, approver.id, 'REJECTED', reason);
}

export async function withdrawErasure(requestId: string, userId: string, reason: string): Promise<void> {
  const request = await prisma.erasureRequest.findUniqueOrThrow({ where: { id: requestId } });
  if (request.requesterId !== userId) throw AppError.forbidden(403, 'Only the person who asked for the erasure can withdraw it');
  await close(requestId, userId, 'WITHDRAWN', reason);
}

/**
 * Always refuses, for every caller and every state of the request, and records that it was asked.
 * The request and its approvals stay as they are.
 */
export async function executeErasure(requestId: string, userId: string): Promise<never> {
  const request = await prisma.erasureRequest.findUniqueOrThrow({ where: { id: requestId } });
  await audit.record({
    action: 'ERASE',
    actorType: 'USER',
    outcome: 'DENIED',
    userId,
    caseId: request.caseId,
    resourceType: 'erasure_request',
    resourceId: requestId,
    metadata: { step: 'execute', reason: 'suspended', requestStatus: request.status },
  });
  throw AppError.conflict(409, 'Erasure is switched off. Nothing was deleted, and the request is kept.');
}
