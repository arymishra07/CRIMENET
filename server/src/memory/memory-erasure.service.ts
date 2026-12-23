import prisma from '../lib/db.js';
import { env } from '../env.js';
import crypto from 'node:crypto';
import { logAuditAction } from '../audit/audit.service.js';
import { AppError } from '../types/app-error.js';
import { Prisma } from '../generated/prisma/client.js';

/** The same words are also kept outside the messages: the model's saved state, a waiting change, the title and the summary. */
const copiesCleared = { checkpointData: Prisma.DbNull, pendingChange: Prisma.DbNull, title: null, metadata: {} };

export async function eraseThread(threadId: string, userId: string): Promise<void> {
  const thread = await prisma.chatThread.findUnique({
    where: { id: threadId },
    include: { messages: true }
  });

  if (!thread || thread.userId !== userId) throw AppError.notFound(404, 'Thread not found');

  // A case under legal hold and a closed case keep everything that was said.
  const caseObj = await prisma.case.findUnique({ where: { id: thread.caseId } });
  if (caseObj?.legalHold) throw AppError.conflict(409, 'Cannot erase memory of a case under legal hold.');
  if (caseObj?.status === 'CLOSED') {
    throw AppError.conflict(409, 'Cannot erase memory on a closed case.');
  }

  // Hash what was erased for audit
  const hash = crypto.createHash('sha256');
  for (const m of thread.messages) {
    hash.update(m.content);
  }
  const erasedHash = hash.digest('hex');

  // Recorded before anything is destroyed: if the audit write fails, nothing is erased.
  await logAuditAction({
    userId,
    action: 'ERASE',
    caseId: thread.caseId,
    resourceType: 'chat_thread',
    resourceId: threadId,
    metadata: { erasedHash },
  });

  await prisma.$transaction([
    prisma.chatMessage.updateMany({ where: { threadId }, data: { redactedAt: new Date(), content: '[REDACTED]' } }),
    prisma.chatThread.update({ where: { id: threadId }, data: copiesCleared }),
    prisma.threadSummary.deleteMany({ where: { threadId } }),
  ]);
}

export async function cleanupExpiredThreads(): Promise<void> {
  const days = env.CHAT_RETENTION_DAYS || 365;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);

  // We should only delete if not on legal hold.
  await prisma.$transaction([
    prisma.chatMessage.updateMany({ where: { createdAt: { lt: cutoff }, redactedAt: null }, data: { redactedAt: new Date(), content: '[EXPIRED]' } }),
    prisma.chatThread.updateMany({ where: { createdAt: { lt: cutoff } }, data: copiesCleared }),
    prisma.threadSummary.deleteMany({ where: { thread: { createdAt: { lt: cutoff } } } }),
  ]);
}

export async function exportCaseMemory(caseId: string, userId: string) {
  const facts = await prisma.caseFact.findMany({ where: { caseId } });
  const journal = await prisma.caseJournalEntry.findMany({ where: { caseId } });
  
  await logAuditAction({
    userId,
    action: 'EXPORT',
    caseId,
    resourceType: 'case_memory',
    resourceId: caseId
  });

  return { facts, journal };
}
