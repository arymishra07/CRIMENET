/**
 * X1 Preliminary Inquiry Service.
 *
 * A PreliminaryInquiry (PI) is mandatory for any cross-scope search.
 * It is visible to the user's supervisor and expires in ≤ 7 days.
 * The daily search budget is tracked per-inquiry.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { env } from '../env.js';
import { logAuditAction } from '../audit/audit.service.js';

export interface CreateInquiryInput {
  userId: string;
  reason: string;
  supervisorId?: string;
  daysValid?: number;
}

const BUDGET_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Create or return the user's inquiry of the last 24 hours. The search budget is counted on the
 * inquiry, so handing out a second one inside that window would hand out a second budget.
 */
export async function createInquiry(input: CreateInquiryInput): Promise<{ id: string; expiresAt: Date }> {
  const current = await prisma.preliminaryInquiry.findFirst({
    where: {
      userId: input.userId,
      createdAt: { gt: new Date(Date.now() - BUDGET_WINDOW_MS) },
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, expiresAt: true },
  });
  if (current) return current;

  const daysValid = Math.min(input.daysValid ?? 3, 7);
  const expiresAt = new Date(Date.now() + daysValid * 24 * 60 * 60 * 1000);

  const inquiry = await prisma.preliminaryInquiry.create({
    data: {
      userId: input.userId,
      reason: input.reason,
      supervisorId: input.supervisorId,
      expiresAt,
    },
  });

  await logAuditAction({
    userId: input.userId,
    action: 'PRELIMINARY_INQUIRY',
    resourceType: 'preliminary_inquiry',
    resourceId: inquiry.id,
    metadata: { reason: input.reason, daysValid },
  });

  return { id: inquiry.id, expiresAt };
}

/** Get the active (non-expired) inquiry for a user. */
export async function getActiveInquiry(userId: string): Promise<{ id: string; searchBudgetUsed: number; expiresAt: Date } | null> {
  const inquiry = await prisma.preliminaryInquiry.findFirst({
    where: {
      userId,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, searchBudgetUsed: true, expiresAt: true },
  });
  return inquiry;
}

/**
 * Consume one search from the budget.
 * Returns remaining budget. Throws 429 if budget exhausted.
 */
export async function consumeSearchBudget(userId: string, inquiryId?: string): Promise<number> {
  const budget = env.CROSS_SCOPE_DAILY_BUDGET;

  // An id supplied by the caller counts only when it is their own inquiry and still open.
  const id = inquiryId
    ? (await prisma.preliminaryInquiry.findFirst({
        where: { id: inquiryId, userId, expiresAt: { gt: new Date() } },
        select: { id: true },
      }))?.id
    : (await getActiveInquiry(userId))?.id;
  if (!id) {
    throw AppError.badRequest(400, 'A PreliminaryInquiry is required for cross-scope search. POST /api/inquiries first.');
  }

  const inquiry = await prisma.preliminaryInquiry.update({
    where: { id },
    data: { searchBudgetUsed: { increment: 1 } },
    select: { searchBudgetUsed: true, expiresAt: true },
  });

  if (inquiry.expiresAt < new Date()) {
    throw AppError.badRequest(400, 'PreliminaryInquiry has expired. Create a new one.');
  }

  if (inquiry.searchBudgetUsed > budget) {
    throw AppError.tooManyRequests(429, `All ${budget} searches of other cases for today are used.`);
  }

  return budget - inquiry.searchBudgetUsed;
}
