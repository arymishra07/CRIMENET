import { withAudit } from '../middleware/audit.middleware.js';
import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth, stillSignedIn } from '../middleware/require-auth.middleware.js';
import { auditScope } from '../audit/audit-scope.js';
import { logger } from '../utils/logger.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { audit, getAuditLogs } from '../audit/audit.service.js';
import { sessionUser } from '../auth/session-user.js';
import { getAuditStats } from '../audit/audit-stats.service.js';
import { withoutNames } from '../audit/without-names.js';
import { verifyAuditEntry, verifyAuditLog } from '../audit/audit-verify.service.js';
import { AuditAction } from '../generated/prisma/client.js';
import { AppError } from '../types/app-error.js';
import { z } from 'zod';
import { parsePagination } from '../validations/pagination.validation.js';

export const auditRouter = Router();

auditRouter.use(requireAuth);

const snapshotSchema = z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/i), exportedAt: z.string().datetime() });

// POST /api/audit/snapshot — records that a map image left the system, with its fingerprint
auditRouter.post(
  '/snapshot',
  requirePermission('map', 'read'),
  asyncHandler(async (req, res) => {
    const snapshot = snapshotSchema.parse(req.body);
    await audit.record({
      action: 'EXPORT',
      actorType: 'USER',
      userId: sessionUser(req).id,
      resourceType: 'map-snapshot',
      resourceId: snapshot.sha256,
      metadata: { exportedAt: snapshot.exportedAt },
      outcome: 'SUCCESS',
    });
    AppResponse.created(res, 'Snapshot recorded.', null);
  })
);

auditRouter.get(
  '/stats',
  withAudit('READ', 'audit-log'),
  requirePermission('auditLog', 'read'),
  asyncHandler(async (req, res) => {
    const stats = await getAuditStats(await auditScope(sessionUser(req)));
    AppResponse.ok(res, 'Audit stats retrieved.', stats);
  })
);

auditRouter.get(
  '/tail',
  withAudit('READ', 'audit-log'),
  requirePermission('auditLog', 'read'),
  asyncHandler(async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const prisma = (await import('../lib/db.js')).default;
    const user = sessionUser(req);
    let lastSeq = -1;
    
    const interval = setInterval(async () => {
      try {
        // The connection outlives the check at its start, so the session is looked at again each time.
        if (!(await stillSignedIn(req))) {
          clearInterval(interval);
          res.end();
          return;
        }
        const newLogs = await prisma.auditLog.findMany({
          where: { AND: [await auditScope(user), lastSeq > -1 ? { seq: { gt: lastSeq } } : {}] },
          orderBy: { seq: 'desc' },
          take: 5
        });
        
        if (newLogs.length > 0 && newLogs[0]) {
          lastSeq = Number(newLogs[0].seq);
          res.write(`data: ${JSON.stringify((await withoutNames(newLogs)).map((log) => ({ ...log, seq: Number(log.seq) })))}\n\n`);
        } else {
          res.write(': keepalive\n\n');
        }
      } catch (err) {
        logger.error(err, '[audit] the live feed could not be read');
      }
    }, 2000);

    req.on('close', () => clearInterval(interval));
  })
);

const auditQuerySchema = z.object({
  action: z.enum(AuditAction).optional(),
  userId: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

auditRouter.get(
  '/',
  withAudit('READ', 'audit-log'),
  requirePermission('auditLog', 'read'),
  asyncHandler(async (req, res) => {
    const { page, pageSize } = parsePagination(req.query);
    const filters = auditQuerySchema.parse(req.query);

    const result = await getAuditLogs({
      page,
      pageSize,
      action: filters.action,
      userId: filters.userId,
      startDate: filters.startDate,
      endDate: filters.endDate,
    }, await auditScope(sessionUser(req)));

    AppResponse.ok(res, 'Audit logs retrieved.', { ...result, data: await withoutNames(result.data) });
  })
);

auditRouter.get(
  '/verify',
  withAudit('READ', 'audit-log'),
  requirePermission('auditLog', 'read'),
  asyncHandler(async (req, res) => {
    // A broken chain is a result, not a server error: the caller must be able to tell it
    // apart from "the check could not run".
    const check = await verifyAuditLog();
    AppResponse.ok(res, check.status === 'invalid' ? 'Audit chain is INVALID' : 'Audit chain checked.', check);
  })
);

const entryParams = z.object({ seq: z.coerce.bigint().positive() });

auditRouter.get(
  '/entries/:seq/verify',
  withAudit('READ', 'audit-log'),
  requirePermission('auditLog', 'read'),
  asyncHandler(async (req, res) => {
    const check = await verifyAuditEntry(entryParams.parse(req.params).seq);
    if (!check) throw AppError.notFound(404, 'There is no audit entry with that number.');
    AppResponse.ok(res, 'Audit entry checked.', check);
  })
);
