/**
 * A chat thread belongs to one user and one case. The stored thread and the paused graph
 * state under the same id are both checked, and a mismatch reads as "not found" so that
 * another person's thread id is not confirmed to exist.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';

export interface ThreadOwner {
  userId?: string;
  caseId?: string;
}

export function findStoredThread(threadId: string) {
  return prisma.chatThread.findUnique({
    where: { id: threadId },
    select: { userId: true, caseId: true },
  });
}

export function assertThreadOwner(
  owners: ReadonlyArray<ThreadOwner | null | undefined>,
  userId: string,
  caseId?: string,
): void {
  const foreign = owners.some(
    (owner) =>
      (owner?.userId && owner.userId !== userId) || (caseId && owner?.caseId && owner.caseId !== caseId),
  );
  if (foreign) throw AppError.notFound(404, 'Thread not found');
}
