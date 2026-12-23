/**
 * A face search covers the caller's own station. Only a supervisor or the station head may take it further
 * (the controller also asks for a reason code). Mount after the multipart parser, which
 * is what fills `req.body`.
 */
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { logAuditAction } from '../audit/audit.service.js';
import { alreadyAudited } from '../audit/denial-marks.js';
import { AppError } from '../types/app-error.js';
import { asyncHandler } from '../utils/async-handler.js';
import { leadsStation } from './policy/index.js';
import { sessionUser } from './session-user.js';

const bodySchema = z.object({ scope: z.literal('STATION').optional() });

export const limitFaceSearchScope = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  if (bodySchema.safeParse(req.body ?? {}).success) return next();
  const user = sessionUser(req);
  if (leadsStation(user.role)) return next();

  await logAuditAction({
    userId: user.id,
    action: 'PERMISSION_DENIED',
    outcome: 'DENIED',
    resourceType: 'face_search',
    metadata: { attempted: 'cross-station' },
  });
  throw alreadyAudited(AppError.forbidden(403, 'Only a supervisor can search beyond your own station.'));
});
