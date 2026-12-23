import { withAudit } from '../middleware/audit.middleware.js';
import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { rateLimitSensitive } from '../middleware/perimeter.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { handleNlQuery, handleChatQuery, handleResumeQuery, handleListChanges } from '../controllers/nl-query.controller.js';
import { uploadSingleFile } from '../middleware/upload.middleware.js';

export const nlQueryRouter = Router();

nlQueryRouter.use(requireAuth);

// GET /api/nl-query/changes — proposed changes this user may decide
nlQueryRouter.get('/changes', withAudit('READ', 'pending-change'), requirePermission('graph', 'approveWrite'), asyncHandler(handleListChanges));

// POST /api/nl-query — case access checked in controller (caseId in body)
nlQueryRouter.post('/',
  rateLimitSensitive, withAudit('RAG_QUERY', 'nl-query'),requirePermission('graph', 'read'),
  asyncHandler(handleNlQuery),
);

// POST /api/nl-query/chat — graph write proposal; case access in controller
nlQueryRouter.post('/chat',
  rateLimitSensitive, withAudit('RAG_QUERY', 'nl-query'),requirePermission('graph', 'proposeWrite'),
  asyncHandler(handleChatQuery),
);

// POST /api/nl-query/chat/:threadId/resume — requires graph:approveWrite
// The right to approve is checked against the thread's case in the controller.
nlQueryRouter.post('/chat/:threadId/resume',
  withAudit('RAG_QUERY', 'nl-query'),requirePermission('graph', 'approveWrite'),
  asyncHandler(handleResumeQuery),
);
