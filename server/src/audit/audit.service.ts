import { logger } from '../utils/logger.js';
import prisma from '../lib/db.js';
import { auditContextStorage } from '../middleware/audit-context.middleware.js';
import type { AuditAction, ActorType, Outcome, Prisma } from '../generated/prisma/client.js';
import { entryHash, GENESIS } from './audit-chain.js';
import { isReadAction } from './read-actions.js';
import crypto from 'node:crypto';

export interface AuditEvent {
  action: AuditAction;
  actorType: ActorType;
  outcome: Outcome;
  userId?: string;
  caseId?: string;
  purpose?: string;
  resourceType: string;
  resourceId?: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}

/** Serialises chain writers across every API instance. */
const CHAIN_LOCK = 0x41554454;

async function append(event: AuditEvent): Promise<void> {
  const ctx = auditContextStorage.getStore();
  const row = {
    action: event.action,
    actorType: event.actorType,
    outcome: event.outcome,
    userId: event.userId,
    caseId: event.caseId,
    purpose: event.purpose,
    resourceType: event.resourceType,
    resourceId: event.resourceId,
    before: event.before ?? undefined,
    after: event.after ?? undefined,
    metadata: event.metadata ?? undefined,
    requestId: ctx?.requestId ?? crypto.randomUUID(),
    sessionId: ctx?.sessionId ?? null,
    ipAddress: ctx?.ipAddress ?? null,
    userAgent: ctx?.userAgent ?? null,
  };

  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CHAIN_LOCK}::bigint)`;
      const last = await tx.auditLog.findFirst({ orderBy: { seq: 'desc' }, select: { entryHash: true } });
      const prevHash = last?.entryHash ?? GENESIS;
      const createdAt = new Date();
      await tx.auditLog.create({
        data: {
          ...row,
          before: row.before as Prisma.InputJsonValue | undefined,
          after: row.after as Prisma.InputJsonValue | undefined,
          metadata: row.metadata as Prisma.InputJsonValue | undefined,
          createdAt,
          prevHash,
          entryHash: entryHash({ ...row, createdAt }, prevHash),
        },
      });
    });
    if (ctx && !isReadAction(event.action)) ctx.writeRecorded = true;
  } catch (err) {
    logger.error(err, '[audit] Failed to write audit log:');
    throw err; // FAILS CLOSED
  }
}

export const audit = {
  record: append,
  /** Reads are written directly too: an event nobody consumed used to lose every one of them. */
  recordRead: append,
};

// Also keep logAuditAction for backwards compatibility with the existing codebase (we'll migrate it soon)
export async function logAuditAction(input: any): Promise<void> {
  await audit.record({
    action: input.action,
    actorType: input.actorType ?? 'USER',
    outcome: input.outcome ?? (input.action === 'PERMISSION_DENIED' ? 'DENIED' : 'SUCCESS'),
    userId: input.userId,
    caseId: input.caseId ?? input.metadata?.caseId,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    before: input.before,
    after: input.after,
    metadata: input.metadata,
  });
}

export interface GetAuditLogsParams {
  page?: number;
  pageSize?: number;
  action?: AuditAction;
  userId?: string;
  startDate?: string;
  endDate?: string;
}

export async function getAuditLogs(params: GetAuditLogsParams, scope: Prisma.AuditLogWhereInput) {
  const page = params.page || 1;
  const pageSize = params.pageSize || 50;
  
  const asked: Prisma.AuditLogWhereInput = {};
  if (params.action) asked.action = params.action;
  if (params.userId) asked.userId = params.userId;
  if (params.startDate || params.endDate) {
    asked.createdAt = {
      ...(params.startDate ? { gte: new Date(params.startDate) } : {}),
      ...(params.endDate ? { lte: new Date(params.endDate) } : {}),
    };
  }
  const where: Prisma.AuditLogWhereInput = { AND: [scope, asked] };

  const [total, data] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      include: {
        user: {
          select: { id: true, name: true, email: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return { data: data.map((row) => ({ ...row, seq: Number(row.seq) })), total, page, pageSize };
}
