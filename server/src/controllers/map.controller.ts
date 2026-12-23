import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppResponse } from '../types/app-response.js';
import { getZoneScores } from '../geospatial/zone-cache.repository.js';
import { computeZoneRiskScores, MAP_WINDOW_DAYS } from '../geospatial/zone-risk.service.js';
import { logAuditAction } from '../audit/audit.service.js';
import { sessionUser } from '../auth/session-user.js';
import { listIncidents } from '../map/incidents.service.js';

const mapQuerySchema = z.object({
  offenseType: z.string().min(1).optional(),
  band: z.enum(['GREEN', 'AMBER', 'RED']).optional(),
  windowDays: z.coerce.number().int().min(1).max(365).optional(),
  jurisdiction: z.string().optional(),
});

const incidentQuerySchema = z.object({
  caseId: z.string().min(1).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  offenseType: z.string().min(1).optional(),
  jurisdictionId: z.string().min(1).optional(),
});

/** GET /api/map/incidents: case locations inside the caller's case scope. */
export async function getMapIncidents(req: Request, res: Response): Promise<void> {
  const user = sessionUser(req);
  const { caseId, from, to, offenseType, jurisdictionId } = incidentQuerySchema.parse(req.query);
  const found = await listIncidents(user, {
    caseId,
    from: from ? new Date(from) : undefined,
    to: to ? new Date(to) : undefined,
    offenseType,
    policeStationId: jurisdictionId,
  });
  await logAuditAction({
    userId: user.id,
    action: 'READ',
    resourceType: 'map_incidents',
    caseId,
    metadata: { count: found.incidents.length, from, to, offenseType, jurisdictionId },
    ipAddress: req.ip,
  });
  AppResponse.ok(res, 'Incidents.', found);
}

/**
 * GET /api/map/zones: risk by cell, from the stored scores. Filters: offenseType, band and
 * jurisdiction (a police station id). Scores are stored for one period only, so another
 * `windowDays` is worked out on the spot.
 */
export async function getMapZones(req: Request, res: Response): Promise<void> {
  const { offenseType, band, windowDays = MAP_WINDOW_DAYS, jurisdiction } = mapQuerySchema.parse(req.query);
  if (windowDays === MAP_WINDOW_DAYS) {
    const scores = await getZoneScores({ offenseType, band, policeStationId: jurisdiction });
    AppResponse.ok(res, 'Zone scores (cached).', scores);
    return;
  }
  const live = await computeZoneRiskScores(jurisdiction, offenseType, windowDays);
  AppResponse.ok(res, 'Zone scores (live).', live.filter((row) => row.offenseType === null && (!band || row.band === band)));
}
