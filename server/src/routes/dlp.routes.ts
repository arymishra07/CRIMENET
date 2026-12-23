/**
 * X2 DLP Routes — tripwires, budget status, device management, watermark trace.
 *
 * POST   /api/tripwires           — AUDIT_LOGGER: create tripwire record
 * GET    /api/tripwires           — AUDIT_LOGGER: list + stats
 * DELETE /api/tripwires/:id       — AUDIT_LOGGER: deactivate tripwire
 * GET    /api/dlp/budget          — Any authenticated: own download budget
 * GET    /api/dlp/devices         — Any authenticated: own registered devices
 * POST   /api/dlp/devices         — Any authenticated: register a device
 * DELETE /api/dlp/devices/:id     — Any authenticated: remove own device
 * POST   /api/watermark/trace     — AUDIT_LOGGER: trace watermark from image
 */
import express, { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { createTripwire, deactivateTripwire, getTripwireStats } from '../dlp/tripwire.service.js';
import { getBudgetStatus } from '../dlp/download-budget.service.js';
import { registerDevice, listDevices, removeDevice } from '../dlp/network-fence.service.js';
import { traceWatermark } from '../dlp/watermark.service.js';
import { sessionUser } from '../auth/session-user.js';

export const dlpRouter = Router();
export const watermarkRouter = Router();

dlpRouter.use(requireAuth);
watermarkRouter.use(requireAuth);

// ── Tripwire management (AUDIT_LOGGER only) ──────────────────────────────────

const createTripwireSchema = z.object({
  resourceType: z.enum(['CASE', 'PERSON', 'PHONE', 'BANK_ACCOUNT', 'VEHICLE', 'EVIDENCE_FILE']),
  resourceId: z.cuid(),
  templateName: z.string().min(1).max(120),
  stationId: z.cuid(),
  rotateAfterDays: z.number().int().min(1).max(365).optional(),
});

dlpRouter.post('/tripwires',
  requirePermission('tripwire', 'write'),
  asyncHandler(async (req, res) => {
    const user = sessionUser(req);
    const body = createTripwireSchema.safeParse(req.body);
    if (!body.success) throw AppError.badRequest(400, body.error.message);
    const { data } = body;
    const id = await createTripwire({
      resourceType: data.resourceType,
      resourceId: data.resourceId,
      templateName: data.templateName,
      stationId: data.stationId,
      createdById: user.id,
      rotateAfterDays: data.rotateAfterDays,
    });
    AppResponse.created(res, 'Tripwire created', { id });
  }),
);

dlpRouter.get('/tripwires',
  withAudit('READ', 'tripwire'),
  requirePermission('tripwire', 'read'),
  asyncHandler(async (req, res) => {
    const stationId = (req.query.stationId as string | undefined);
    if (!stationId) throw AppError.badRequest(400, 'stationId is required');
    const stats = await getTripwireStats(stationId);
    AppResponse.ok(res, 'Tripwire stats', stats);
  }),
);

dlpRouter.delete('/tripwires/:id',
  requirePermission('tripwire', 'manage'),
  asyncHandler(async (req, res) => {
    const user = sessionUser(req);
    await deactivateTripwire(req.params.id as string, user.id);
    AppResponse.noContent(res, 'Tripwire deactivated');
  }),
);

// ── Budget self-service (any role) ───────────────────────────────────────────

dlpRouter.get('/budget',
  asyncHandler(async (req, res) => {
    const user = sessionUser(req);
    const status = await getBudgetStatus(user.id, user.role);
    AppResponse.ok(res, 'Download budget status', status);
  }),
);

// ── Device management (any role) ─────────────────────────────────────────────

const registerDeviceSchema = z.object({
  credentialId: z.string().min(1).max(256),
  deviceName: z.string().min(1).max(120),
});

dlpRouter.get('/devices',
  asyncHandler(async (req, res) => {
    const user = sessionUser(req);
    const devices = await listDevices(user.id);
    AppResponse.ok(res, 'Registered devices', { devices });
  }),
);

dlpRouter.post('/devices',
  asyncHandler(async (req, res) => {
    const user = sessionUser(req);
    const body = registerDeviceSchema.safeParse(req.body);
    if (!body.success) throw AppError.badRequest(400, body.error.message);
    const id = await registerDevice({
      userId: user.id,
      credentialId: body.data.credentialId,
      deviceName: body.data.deviceName,
    });
    AppResponse.created(res, 'Device registered', { id });
  }),
);

dlpRouter.delete('/devices/:id',
  asyncHandler(async (req, res) => {
    const user = sessionUser(req);
    await removeDevice(req.params.id as string, user.id);
    AppResponse.noContent(res, 'Device removed');
  }),
);

// ── Watermark trace (AUDIT_LOGGER only) ──────────────────────────────────────

watermarkRouter.post('/trace',
  withAudit('READ', 'watermark-trace'),
  requirePermission('tripwire', 'read'), // Reuse tripwire read = AUDIT_LOGGER
  express.raw({ type: ['image/*', 'application/octet-stream'], limit: '25mb' }),
  asyncHandler(async (req, res) => {
    // Expect raw image bytes in body (Content-Type: image/png or image/jpeg)
    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      throw AppError.badRequest(400, 'Image buffer required in request body (Content-Type: image/png|jpeg).');
    }
    const result = await traceWatermark(buf);
    AppResponse.ok(res, 'Watermark trace result', result);
  }),
);
