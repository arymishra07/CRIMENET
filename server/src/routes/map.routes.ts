import { withAudit } from '../middleware/audit.middleware.js';
import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { getMapIncidents, getMapZones } from '../controllers/map.controller.js';

export const mapRouter = Router();

// Auth required; `map:read` is granted per role in the policy matrix.
mapRouter.use(requireAuth);

/**
 * GET /api/map/zones
 * Query params:
 *   offenseType  — filter to a specific offense type (e.g. MURDER)
 *   band         — GREEN | AMBER | RED
 *   windowDays   — integer, triggers live recompute for the given past N days
 *   jurisdiction — policeStationId (logged, reserved for future scoping)
 */
mapRouter.get('/zones',
  withAudit('READ', 'map'),requirePermission('map', 'read'),
  asyncHandler(getMapZones),
);

/** GET /api/map/incidents?caseId&from&to&offenseType&jurisdictionId */
mapRouter.get('/incidents',
  withAudit('READ', 'map'),requirePermission('map', 'read'),
  asyncHandler(getMapIncidents),
);
