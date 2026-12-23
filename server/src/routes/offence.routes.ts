import { Router } from 'express';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { searchOffences } from '../offence/offence.service.js';
import { SearchOffenceQuerySchema } from '../offence/offence.schemas.js';
import { AppResponse } from '../types/app-response.js';

export const offenceRouter = Router();

offenceRouter.use(requireAuth);

offenceRouter.get(
  '/',
  requirePermission('offence', 'read'),
  asyncHandler(async (req, res) => {
    const opts = SearchOffenceQuerySchema.parse(req.query);
    const results = await searchOffences(opts);
    return AppResponse.ok(res, 'Offences retrieved', results);
  })
);
