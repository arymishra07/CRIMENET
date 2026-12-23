import { Router } from 'express';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { AppResponse } from '../types/app-response.js';
import prisma from '../lib/db.js';
import { POLICY_MATRIX } from '../auth/policy/index.js';
import type { Role } from '../auth/policy/types.js';
import { lastSignIn, reportNotMe } from '../auth/last-sign-in.service.js';

export const meRouter = Router();

/**
 * Sent by the browser when the officer has used the keyboard, mouse or screen since the last time.
 * Nothing else keeps a session alive.
 */
meRouter.post(
  '/activity',
  requireAuth,
  asyncHandler(async (req, res) => {
    await prisma.session.updateMany({ where: { id: req.session.session.id }, data: { updatedAt: new Date() } });
    res.status(204).end();
  }),
);

/** The sign-in before this one, for its owner to recognise. */
meRouter.get(
  '/last-sign-in',
  requireAuth,
  asyncHandler(async (req, res) => {
    AppResponse.ok(res, 'Last sign-in', await lastSignIn(req.session.user.id, req.session.session));
  }),
);

/** "This was not me": ends every other session of this account and raises an alert. */
meRouter.post(
  '/not-me',
  requireAuth,
  asyncHandler(async (req, res) => {
    AppResponse.ok(res, 'The other sign-ins have been ended', await reportNotMe(req.session.user, req.session.session));
  }),
);

meRouter.get(
  '/permissions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const role = (req.session?.user as any)?.role as Role;
    const matrix = POLICY_MATRIX[role];
    if (!matrix) {
      AppResponse.ok(res, 'Permissions', { role: role ?? null, permissions: [] });
      return;
    }
    
    // We map the matrix into a flat array of { resource, action, scope }
    const permissions: any[] = [];
    for (const [resource, actions] of Object.entries(matrix)) {
      if (actions) {
        for (const [action, scope] of Object.entries(actions)) {
           // We just yield the ones present
           permissions.push({ resource, action, scope });
        }
      }
    }
    
    AppResponse.ok(res, 'Permissions', { role, permissions });
  })
);
