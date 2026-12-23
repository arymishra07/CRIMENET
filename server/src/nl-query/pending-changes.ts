/** Changes to the graph that were proposed in a case chat and are waiting for a decision. */
import prisma from '../lib/db.js';
import { Prisma } from '../generated/prisma/client.js';
import { buildCaseScope } from '../auth/case-access.service.js';
import { isOwnWork } from '../auth/own-work.js';
import type { SessionUser } from '../auth/session-user.js';

export interface PendingChange {
  proposal: unknown;
  proposalType: string;
  reasoning: string;
  resolvedNames: Record<string, string>;
  requestedById: string;
  requestedAt: string;
}

export async function savePending(threadId: string, caseId: string, change: PendingChange): Promise<void> {
  const pendingChange = JSON.parse(JSON.stringify(change)) as Prisma.InputJsonValue;
  await prisma.chatThread.upsert({
    where: { id: threadId },
    update: { pendingChange },
    create: { id: threadId, caseId, userId: change.requestedById, pendingChange },
  });
}

export async function findPending(threadId: string): Promise<{ caseId: string; change: PendingChange } | null> {
  const row = await prisma.chatThread.findUnique({ where: { id: threadId }, select: { caseId: true, pendingChange: true } });
  if (!row?.pendingChange) return null;
  return { caseId: row.caseId, change: row.pendingChange as unknown as PendingChange };
}

/** Taken by the one who decides. False when somebody else was faster. */
export async function claimPending(threadId: string): Promise<boolean> {
  const { count } = await prisma.chatThread.updateMany({ where: { id: threadId, pendingChange: { not: Prisma.DbNull } }, data: { pendingChange: Prisma.DbNull } });
  return count === 1;
}

/** Waiting changes on the cases the approver may decide on, oldest first. */
export async function listPending(user: SessionUser) {
  const threads = await prisma.chatThread.findMany({
    where: { pendingChange: { not: Prisma.DbNull }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { id: true, caseId: true, pendingChange: true },
  });
  if (threads.length === 0) return [];

  const cases = await prisma.case.findMany({
    where: { AND: [{ id: { in: threads.map((t) => t.caseId) } }, (await buildCaseScope(user)) as Prisma.CaseWhereInput] },
    select: { id: true, firNumber: true },
  });
  const firs = new Map(cases.map((c) => [c.id, c.firNumber]));
  const mine = threads.filter((t) => firs.has(t.caseId));

  const people = await prisma.user.findMany({
    where: { id: { in: mine.map((t) => (t.pendingChange as unknown as PendingChange).requestedById) } },
    select: { id: true, name: true },
  });
  const names = new Map(people.map((p) => [p.id, p.name]));

  return mine
    .map((t) => {
      const change = t.pendingChange as unknown as PendingChange;
      return {
        threadId: t.id,
        caseId: t.caseId,
        firNumber: firs.get(t.caseId) ?? null,
        mayApprove: !isOwnWork(user.id, [change.requestedById]),
        requestedBy: names.get(change.requestedById) ?? 'Unknown officer',
        requestedAt: change.requestedAt,
        proposal: change.proposal,
        proposalType: change.proposalType,
        resolvedNames: change.resolvedNames,
        reasoning: change.reasoning,
      };
    })
    .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
}
