import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { withAudit } from '../middleware/audit.middleware.js';
import * as peopleController from '../controllers/people.controller.js';
import { caseOfLink, getProtection, postProtection } from '../sensitive/protection.controller.js';

export const peopleRouter = Router();

peopleRouter.use(requireAuth);

peopleRouter.get('/',
  withAudit('READ', 'person'),
  requirePermission('person', 'read'),
  asyncHandler(peopleController.getPeople),
);

// A person in a case. Whoever may change the case may protect; taking it away is checked in the handler as well.
peopleRouter.get('/links/:linkId/protection',
  withAudit('READ', 'person-protection', (req) => String(req.params.linkId)),
  requirePermission('person', 'read', { caseResolver: caseOfLink }),
  asyncHandler(getProtection),
);

peopleRouter.post('/links/:linkId/protection',
  requirePermission('case', 'update', { caseResolver: caseOfLink }),
  asyncHandler(postProtection),
);

peopleRouter.get('/:id',
  withAudit('READ', 'person', (req) => String(req.params.id)),
  requirePermission('person', 'read'),
  asyncHandler(peopleController.getPersonProfile),
);
