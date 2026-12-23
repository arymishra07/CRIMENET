import { withAudit } from '../middleware/audit.middleware.js';
/**
 * InvitedUser routes — all endpoints under /api/invited-users.
 *
 * ADMIN-only: both endpoints are gated by requirePermission("userManagement").
 *
 * Pattern rules (PATTERNS.md §2):
 *   - asyncHandler is applied HERE, not in controllers.
 *   - Middleware (requireAuth, requirePermission) is applied per-route.
 */

import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import {
  getInvitedUsers,
  createInvite,
  revokeInvite,
  resendInvite,
  updateInviteRole,
} from '../controllers/invited-user.controller.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';

const invitedUserRouter = Router();

/**
 * GET /api/invited-users
 * Returns all InvitedUser rows (ADMIN only).
 */
invitedUserRouter.get('/',
  withAudit('READ', 'invited-user'),requireAuth,
  requirePermission('userManagement', 'read'),
  asyncHandler(getInvitedUsers),
);

/**
 * POST /api/invited-users
 * Creates a new invite (ADMIN only).
 * Body: { email, role, policeStationId? }
 */
invitedUserRouter.post('/',
  withAudit('INVITE_CREATE', 'invited-user'),requireAuth,
  requirePermission('userManagement', 'write'),
  requireStepUpMfa,
  asyncHandler(createInvite),
);

/**
 * PATCH /api/invited-users/:id/role
 * Changes the role of an invite (ADMIN only).
 */
invitedUserRouter.patch('/:id/role',
  withAudit('WRITE', 'invited-user'),requireAuth,
  requireStepUpMfa,
  requirePermission('userManagement', 'write'),
  asyncHandler(updateInviteRole),
);

/**
 * POST /api/invited-users/:id/revoke
 * Revokes an invite (ADMIN only).
 */
invitedUserRouter.post('/:id/revoke',
  withAudit('INVITE_CREATE', 'invited-user'),requireAuth,
  requirePermission('userManagement', 'write'),
  asyncHandler(revokeInvite),
);

/**
 * POST /api/invited-users/:id/resend
 * Extends the expiry of a pending invite (ADMIN only).
 */
invitedUserRouter.post('/:id/resend',
  withAudit('INVITE_CREATE', 'invited-user'),requireAuth,
  requirePermission('userManagement', 'write'),
  asyncHandler(resendInvite),
);

export { invitedUserRouter };
