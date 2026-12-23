/** The states of an erasure request, and the only way from one to the next: one update that names the state it leaves. */
import prisma from '../../lib/db.js';
import type { ErasureRequest, ErasureStatus, Prisma } from '../../generated/prisma/client.js';
import { audit } from '../../audit/audit.service.js';
import { AppError } from '../../types/app-error.js';

type Tx = Prisma.TransactionClient;

export const CLOSED: readonly ErasureStatus[] = ['REJECTED', 'COMPLETED', 'FAILED', 'WITHDRAWN', 'REHEARSED'];
export const AWAITS_APPROVAL: readonly ErasureStatus[] = ['PENDING', 'APPROVED_PARTIAL', 'ON_HOLD'];
const AWAITS_INVENTORY: readonly ErasureStatus[] = ['APPROVED_FULL', 'ON_HOLD', 'INVENTORIED', 'WAITING', 'RECONCILED'];
const AWAITS_REHEARSAL: readonly ErasureStatus[] = ['INVENTORIED', 'WAITING'];

type Row = Pick<ErasureRequest, 'status' | 'leaseUntil' | 'requesterId' | 'supervisorId' | 'adminId'>;

/** A worker that has not been heard of for its whole lease has lost the request. */
const abandoned = ({ status, leaseUntil }: Row, now: Date) => status === 'REHEARSING' && (!leaseUntil || leaseUntil < now);
export const canTakeInventory = (request: Row, now = new Date()) => AWAITS_INVENTORY.includes(request.status) || abandoned(request, now);
export const canRehearse = (request: Row, now = new Date()) => AWAITS_REHEARSAL.includes(request.status) || abandoned(request, now);
/** Two people, and neither is the one who asked. Requests from before this rule may fail it. */
export const approvedByTwoOthers = ({ requesterId, supervisorId, adminId }: Row) =>
  !!supervisorId && !!adminId && new Set([requesterId, supervisorId, adminId]).size === 3;

export const HELD = 'This case is under legal hold. The request waits, and nothing goes on until the hold is lifted.';
export const CHANGED = 'The request has changed since you opened it. Load it again.';

/**
 * Leaves `from` for the state in `data`, unless somebody else was faster or the case is under legal hold.
 * The case row is locked for the moment, so a hold set at the same time is either seen here or waits.
 */
export async function goForward(
  { id, caseId, fence }: Pick<ErasureRequest, 'id' | 'caseId' | 'fence'>,
  from: ErasureStatus,
  data: Prisma.ErasureRequestUpdateManyMutationInput,
  alongside?: (tx: Tx) => Promise<unknown>,
): Promise<'DONE' | 'HELD' | 'TAKEN'> {
  return prisma.$transaction(async (tx) => {
    const [theCase] = await tx.$queryRaw<Array<{ legalHold: boolean }>>`SELECT "legalHold" FROM "case" WHERE "id" = ${caseId} FOR SHARE`;
    if (!theCase) throw AppError.notFound(404, 'The case of this request was not found.');
    const { count } = await tx.erasureRequest.updateMany({
      where: { id, status: from, fence },
      data: theCase.legalHold ? { status: 'ON_HOLD', fence: { increment: 1 }, leaseUntil: null } : data,
    });
    if (count !== 1) return 'TAKEN';
    if (theCase.legalHold) return 'HELD';
    await alongside?.(tx);
    return 'DONE';
  });
}

/** Ids, states and numbers only: the reason and everything about the case stay out of the log's free part. */
export async function note(request: Pick<ErasureRequest, 'id' | 'caseId'>, userId: string, step: string, more: Record<string, unknown> = {}): Promise<void> {
  await audit.record({
    action: 'WRITE', actorType: 'USER', outcome: 'SUCCESS', userId, caseId: request.caseId,
    resourceType: 'erasure_request', resourceId: request.id, metadata: { step, ...more },
  });
}

/** For a step that was not taken: says why, and writes a hold down. */
export async function refuseStep(outcome: 'HELD' | 'TAKEN', request: Pick<ErasureRequest, 'id' | 'caseId'>, userId: string): Promise<never> {
  if (outcome === 'HELD') {
    await note(request, userId, 'stopped_by_legal_hold');
    throw AppError.conflict(409, HELD);
  }
  throw AppError.conflict(409, CHANGED);
}
