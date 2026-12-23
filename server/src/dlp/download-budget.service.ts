/**
 * X2 — Download Budget Service
 *
 * Enforces per-user daily download limits (files + MB).
 * Role-based defaults from env; per-classification multipliers.
 *
 * Budget window: calendar day (UTC midnight reset).
 * On budget exhaustion: step-up MFA signal + SecurityAlert + 429.
 *
 * Own-upload rule (per task spec):
 *  - ROUTINE case: ROUTINE download is allowed (budgeted + watermarked + audited)
 *  - SENSITIVE/RESTRICTED case: must have supervisor-approved DOWNLOAD grant
 */
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { AppError } from '../types/app-error.js';
import { logAuditAction } from '../audit/audit.service.js';
import { anchorOnLedger } from '../ledger/ledger-client.service.js';
import { leadsStation, type Role } from '../auth/policy/index.js';
import type { CaseClassification } from '../generated/prisma/enums.js';

export interface BudgetLimits {
  maxFilesDay: number;
  maxMbDay: number;
}

/** Response shape: plain JSON values only (the response filter drops `Date` objects). */
export interface BudgetStatus {
  filesUsed: number;
  bytesUsed: number;
  maxFilesDay: number;
  maxMbDay: number;
  windowStart: string;
  exhausted: boolean;
}

/** Role-based daily budget defaults from env. */
export function getBudgetLimits(role: Role, classification?: CaseClassification): BudgetLimits {
  let maxFilesDay: number;
  let maxMbDay: number;

  if (role === 'FORENSIC_EXPERT') {
    maxFilesDay = env.DLP_BUDGET_FORENSIC_FILES_DAY;
    maxMbDay = env.DLP_BUDGET_FORENSIC_MB_DAY;
  } else if (leadsStation(role)) {
    maxFilesDay = env.DLP_BUDGET_SUPERVISOR_FILES_DAY;
    maxMbDay = env.DLP_BUDGET_SUPERVISOR_MB_DAY;
  } else {
    // INSPECTOR, ANALYST, or anything else
    maxFilesDay = env.DLP_BUDGET_INSPECTOR_FILES_DAY;
    maxMbDay = env.DLP_BUDGET_INSPECTOR_MB_DAY;
  }

  // SENSITIVE: 50% reduction
  if (classification === 'SENSITIVE') {
    maxFilesDay = Math.max(1, Math.floor(maxFilesDay / 2));
    maxMbDay = Math.max(1, Math.floor(maxMbDay / 2));
  }
  // RESTRICTED: 25% of normal (strict)
  if (classification === 'RESTRICTED') {
    maxFilesDay = Math.max(1, Math.floor(maxFilesDay / 4));
    maxMbDay = Math.max(1, Math.floor(maxMbDay / 4));
  }

  return { maxFilesDay, maxMbDay };
}

function getWindowStart(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Clears the counters and the alert flag when the stored window belongs to an earlier day. */
async function rollOver(userId: string, windowStart: Date): Promise<void> {
  await prisma.downloadBudget.updateMany({
    where: { userId, period: 'DAY', windowStart: { lt: windowStart } },
    data: { windowStart, filesCount: 0, bytesCount: 0n, alertRaised: false },
  });
}

/**
 * Check if the user has budget remaining. Throws 429 if exhausted.
 * Returns true if the budget should trigger a step-up MFA prompt (at 80% usage).
 */
export async function checkBudget(
  userId: string,
  role: Role,
  sizeBytes: bigint,
  classification?: CaseClassification,
): Promise<{ stepUpRequired: boolean }> {
  const limits = getBudgetLimits(role, classification);
  const windowStart = getWindowStart();
  const maxBytes = BigInt(limits.maxMbDay) * BigInt(1024 * 1024);

  await rollOver(userId, windowStart);
  const budget = await prisma.downloadBudget.upsert({
    where: { userId_period: { userId, period: 'DAY' } },
    update: {},
    create: { userId, period: 'DAY', windowStart, filesCount: 0, bytesCount: 0n },
  });

  const newFiles = budget.filesCount + 1;
  const newBytes = budget.bytesCount + sizeBytes;

  if (newFiles > limits.maxFilesDay || newBytes > maxBytes) {
    // Raise alert once per window
    if (!budget.alertRaised) {
      await prisma.downloadBudget.update({
        where: { userId_period: { userId, period: 'DAY' } },
        data: { alertRaised: true },
      });
      await prisma.securityAlert.create({
        data: { userId, kind: 'DOWNLOAD_BUDGET_EXCEEDED', severity: 'HIGH',
          evidence: { filesAttempted: newFiles, maxFiles: limits.maxFilesDay, role, classification } },
      });
    }
    await logAuditAction({
      userId, action: 'DOWNLOAD_BUDGET_EXCEEDED', resourceType: 'evidence',
      metadata: { newFiles, maxFilesDay: limits.maxFilesDay, sizeBytes: sizeBytes.toString(), role, classification },
    });
    throw AppError.tooManyRequests(429, 'Download budget exhausted for today. Step-up MFA required to continue.');
  }

  // Step-up warning at 80% usage
  const stepUpRequired = newFiles >= Math.ceil(limits.maxFilesDay * 0.8) ||
    newBytes >= BigInt(Math.ceil(Number(maxBytes) * 0.8));

  return { stepUpRequired };
}

/**
 * Record a completed download. Updates the budget counter and writes a
 * DownloadReceipt anchored on the ledger.
 */
export async function recordDownload(opts: {
  userId: string;
  evidenceFileId: string;
  grantId: string | null;
  deliveredSha256: string;
  /** Null when the delivered copy carries no watermark. */
  watermarkId: string | null;
  /** The untouched original, not a copy. */
  original?: boolean;
  caseId?: string;
  sizeBytes: bigint;
  role: Role;
  classification?: CaseClassification;
}): Promise<string> {
  const windowStart = getWindowStart();

  await rollOver(opts.userId, windowStart);
  await prisma.downloadBudget.upsert({
    where: { userId_period: { userId: opts.userId, period: 'DAY' } },
    create: {
      userId: opts.userId, period: 'DAY', windowStart,
      filesCount: 1, bytesCount: opts.sizeBytes,
    },
    update: {
      filesCount: { increment: 1 },
      bytesCount: { increment: opts.sizeBytes },
    },
  });

  const receipt = await prisma.downloadReceipt.create({
    data: {
      userId: opts.userId,
      evidenceFileId: opts.evidenceFileId,
      grantId: opts.grantId,
      deliveredSha256: opts.deliveredSha256,
      watermarkId: opts.watermarkId,
      sizeBytes: opts.sizeBytes,
    },
  });

  // Anchor receipt hash on ledger (non-blocking)
  const anchor = await anchorOnLedger({
    type: 'DOWNLOAD_RECEIPT',
    resourceType: 'download_receipt',
    resourceId: receipt.id,
    payloadHash: opts.deliveredSha256,
    idempotencyKey: receipt.id,
  });

  if (anchor?.id) {
    await prisma.downloadReceipt.update({
      where: { id: receipt.id },
      data: { ledgerAnchorId: anchor.id },
    });
  }

  await logAuditAction({
    userId: opts.userId,
    action: 'DOWNLOAD_RECEIPT',
    resourceType: 'download_receipt',
    resourceId: receipt.id,
    caseId: opts.caseId,
    metadata: {
      evidenceFileId: opts.evidenceFileId,
      watermarked: opts.watermarkId !== null,
      ...(opts.watermarkId === null
        ? { note: opts.original ? 'The original as it was received.' : 'This copy carries no watermark: the file type cannot hold one.' }
        : { watermarkId: opts.watermarkId }),
      sizeBytes: opts.sizeBytes.toString(),
    },
  });

  return receipt.id;
}

/** Return current budget status for the requesting user. */
export async function getBudgetStatus(userId: string, role: Role): Promise<BudgetStatus> {
  const limits = getBudgetLimits(role);
  const windowStart = getWindowStart();
  const budget = await prisma.downloadBudget.findUnique({
    where: { userId_period: { userId, period: 'DAY' } },
  });
  const current = budget && budget.windowStart >= windowStart ? budget : null;
  const filesUsed = current?.filesCount ?? 0;
  const bytesUsed = current?.bytesCount ?? 0n;
  const maxBytes = BigInt(limits.maxMbDay) * BigInt(1024 * 1024);

  return {
    filesUsed, bytesUsed: Number(bytesUsed), windowStart: windowStart.toISOString(),
    maxFilesDay: limits.maxFilesDay, maxMbDay: limits.maxMbDay,
    exhausted: filesUsed >= limits.maxFilesDay || bytesUsed >= maxBytes,
  };
}
