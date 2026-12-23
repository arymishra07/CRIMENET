import { Router } from 'express';
import type { Request } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import prisma from '../lib/db.js';
import { loadProtection } from '../sensitive/protected-text.js';
import { shownNames } from '../sensitive/shown-names.js';
import { getCaseDays } from '../timeline/case-days.service.js';
import { getCaseTimeline } from '../timeline/case-timeline.service.js';

/** A window of time. `to` is the first moment that is no longer wanted. */
export const TimelineQuerySchema = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

// Mounted at /api/cases/:id/timeline — the case comes from the path.
export const caseTimelineRouter = Router({ mergeParams: true });

caseTimelineRouter.use(requireAuth);

const caseResolver = async (req: Request) => req.params.id as string | undefined;

caseTimelineRouter.get('/',
  withAudit('READ', 'case-timeline', (req) => req.params.id as string),
  requirePermission('case', 'read', { caseResolver }),
  asyncHandler(async (req, res) => {
    const asked = TimelineQuerySchema.safeParse(req.query);
    if (!asked.success) throw AppError.badRequest(400, 'The start or the end of the time asked for is not a date.');
    const caseId = req.params.id as string;
    const { mask } = await loadProtection(caseId, await shownNames(req, caseId));
    const [timeline, days] = await Promise.all([
      getCaseTimeline(caseId, prisma, asked.data, mask),
      // The days of the whole case are drawn once; a look into one window does not change them.
      asked.data.from || asked.data.to ? undefined : getCaseDays(caseId),
    ]);
    AppResponse.ok(res, 'Case timeline fetched.', { ...timeline, ...days });
  }),
);
