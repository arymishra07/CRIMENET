/** Accounts that already exist, under /api/users. ADMIN only, by the permission matrix. */
import { Router } from 'express';
import { withAudit } from '../middleware/audit.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { demandNewAuthenticator, endUserSessions, getUsers, resetUserSecondFactor, restoreUser, suspendUser } from '../controllers/user.controller.js';

const userRouter = Router();

userRouter.get('/',
  withAudit('READ', 'user'), requireAuth, requirePermission('userManagement', 'read'),
  asyncHandler(getUsers),
);

// The changes write their own audit entry, naming what was done.
userRouter.post('/demand-new-authenticator',
  requireAuth, requirePermission('userManagement', 'write'), requireStepUpMfa, asyncHandler(demandNewAuthenticator),
);
userRouter.post('/:id/suspend',
  requireAuth, requirePermission('userManagement', 'write'), requireStepUpMfa, asyncHandler(suspendUser),
);
userRouter.post('/:id/restore',
  requireAuth, requirePermission('userManagement', 'write'), requireStepUpMfa, asyncHandler(restoreUser),
);
userRouter.post('/:id/end-sessions',
  requireAuth, requirePermission('userManagement', 'write'), requireStepUpMfa, asyncHandler(endUserSessions),
);
userRouter.post('/:id/reset-second-factor',
  requireAuth, requirePermission('userManagement', 'write'), requireStepUpMfa, asyncHandler(resetUserSecondFactor),
);

export { userRouter };
