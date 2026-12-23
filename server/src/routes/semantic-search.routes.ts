import { AppError } from '../types/app-error.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { rateLimitSensitive } from '../middleware/perimeter.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { handleSemanticSearch } from '../controllers/semantic-search.controller.js';

export const semanticSearchRouter = Router();

semanticSearchRouter.use(requireAuth);

// Case access resolved in controller (caseId from query param, uses buildCaseScope for access)
semanticSearchRouter.get('/',
  rateLimitSensitive, withAudit('READ', 'semantic-search'),requirePermission('graph', 'read', {
    caseResolver: async (req) => {
      if (typeof req.query.caseId !== 'string') throw AppError.badRequest(400, 'Valid caseId is required');
      return req.query.caseId;
    },
  }),
  asyncHandler(handleSemanticSearch),
);
