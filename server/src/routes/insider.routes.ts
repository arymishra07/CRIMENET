import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { AppResponse } from '../types/app-response.js';
import { AppError } from '../types/app-error.js';
import { sessionUser } from '../auth/session-user.js';
import { Role } from '../auth/policy/types.js';
import { JmlService } from '../insider/jml.service.js';
import { listSecurityAlerts, setAlertStatus } from '../insider/security-alerts.service.js';
import { withAudit } from '../middleware/audit.middleware.js';
import prisma from '../lib/db.js';
import { logAuditAction } from '../audit/audit.service.js';

export const insiderRouter = Router();

const personnelEventSchema = z.object({
  userId: z.string().min(1),
  eventType: z.enum(['transfer', 'promotion', 'suspension', 'clearance_lost', 'retirement']),
  effectiveDate: z.string().min(1),
  newStationId: z.string().min(1).optional(),
  newRole: z.enum(Role).optional(),
});

// Webhook from HR/Admin system
insiderRouter.post(
  '/admin/personnel-events',
  asyncHandler(async (req, res) => {
    const signature = req.headers['x-signature'] as string;
    if (!signature) {
      throw AppError.unauthorized(401, 'Missing signature');
    }

    const rawBody = JSON.stringify(req.body);
    if (!JmlService.verifyWebhookSignature(rawBody, signature)) {
      throw AppError.unauthorized(401, 'Invalid signature');
    }

    const payload = personnelEventSchema.parse(req.body);
    await JmlService.processPersonnelEvent(payload);
    await logAuditAction({
      action: 'USER_UPDATE',
      resourceType: 'user',
      resourceId: payload.userId,
      metadata: { source: 'hr-webhook', eventType: payload.eventType },
    });

    return AppResponse.ok(res, 'OK', { success: true });
  })
);

// User acknowledging monitoring notice
insiderRouter.post(
  '/acknowledge-notice',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = sessionUser(req).id;
    await prisma.user.update({
      where: { id: userId },
      data: { monitoringNoticeAckAt: new Date() },
    });
    await logAuditAction({ userId, action: 'USER_UPDATE', resourceType: 'user', resourceId: userId, metadata: { field: 'monitoringNoticeAckAt' } });
    return AppResponse.ok(res, 'OK', { success: true });
  })
);

// U6 API - Audit Cell Only
insiderRouter.get(
  '/heatmap',
  requireAuth,
  requirePermission('insider', 'manage'),
  asyncHandler(async (req, res) => {
    const scores = await prisma.userRiskScore.findMany({
      orderBy: { computedAt: 'desc' },
      take: 100, // naive latest
    });

    await logAuditAction({
      userId: sessionUser(req).id,
      action: 'READ',
      resourceType: 'insider_heatmap',
      metadata: { rows: scores.length },
    });

    return AppResponse.ok(res, 'OK', { data: scores });
  })
);

insiderRouter.get(
  '/alerts',
  requireAuth,
  requirePermission('insider', 'manage'),
  asyncHandler(async (req, res) => {
    // Open insider cases stand in for alerts.
    const cases = await prisma.insiderCase.findMany({
      where: { status: 'OPEN' },
    });
    await logAuditAction({ userId: sessionUser(req).id, action: 'READ', resourceType: 'insider_case', metadata: { rows: cases.length } });
    return AppResponse.ok(res, 'OK', { data: cases });
  })
);

const alertQuerySchema = z.object({ show: z.enum(['unresolved', 'closed']).default('unresolved') });
const alertStatusSchema = z.object({ status: z.enum(['ACK', 'CLOSED']) });

insiderRouter.get(
  '/security-alerts',
  requireAuth,
  withAudit('READ', 'security_alert'),
  requirePermission('insider', 'manage'),
  asyncHandler(async (req, res) => {
    const { show } = alertQuerySchema.parse(req.query);
    return AppResponse.ok(res, 'Security alerts.', await listSecurityAlerts(show));
  })
);

insiderRouter.patch(
  '/security-alerts/:id',
  requireAuth,
  withAudit('WRITE', 'security_alert'),
  requirePermission('insider', 'manage'),
  asyncHandler(async (req, res) => {
    const { status } = alertStatusSchema.parse(req.body ?? {});
    await setAlertStatus(sessionUser(req).id, String(req.params.id), status);
    return AppResponse.ok(res, 'Alert updated.', { success: true });
  })
);
