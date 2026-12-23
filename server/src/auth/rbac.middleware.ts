/**
 * RBAC middleware — action-aware `requirePermission(resource, action)` factory.
 *
 * P04 changes:
 * - Checks the specific (resource, action) pair — not just resource presence.
 * - Optional `caseResolver` option derives caseId from the TARGET resource
 *   (not from req.body.caseId, which is untrusted when a resource id is present).
 * - Warrant gate moved to requireWarrant() helper; no longer embedded here.
 */

import type { NextFunction, Request, Response } from 'express';
import { hasPermission, Role } from './policy/index.js';
import type { Resource, Action } from './policy/types.js';
import { AppError } from '../types/app-error.js';
import { asyncHandler } from '../utils/async-handler.js';
import { describeDenial } from '../audit/denial-marks.js';
import { requireCaseAccess } from './case-access.service.js';
import type { CaseUser } from './case-access.service.js';

export type CaseResolver = (req: Request) => Promise<string | null | undefined>;

export interface RequirePermissionOptions {
  /** If provided, the resolved caseId will be access-checked against the caller. */
  caseResolver?: CaseResolver;
}

function extractUser(req: Request): { userId: string; role: Role } {
  const sessionUser = req.session?.user as Record<string, unknown> | undefined;
  const userRole = sessionUser?.['role'] as string | undefined | null;
  const userId   = sessionUser?.['id']   as string | undefined;

  if (!userRole || !userId) {
    throw AppError.forbidden(403, 'Your account has no role assigned. Contact your admin.');
  }
  if (!Object.values(Role).includes(userRole as Role)) {
    throw AppError.forbidden(403, `Unknown role "${userRole}".`);
  }
  return { userId, role: userRole as Role };
}

/**
 * Middleware factory. Checks (resource, action) permission.
 * If opts.caseResolver is provided, additionally calls resolveCaseAccess().
 */
export function requirePermission(
  resource: Resource,
  action: Action,
  opts: RequirePermissionOptions = {},
) {
  const mw = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
    const { userId, role } = extractUser(req);

    if (!hasPermission(role, resource, action)) {
      const refusal = AppError.forbidden(
        403,
        `Role "${role}" does not have "${action}" access to "${resource}".`,
      );
      // Named in the audit entry where it can be told; a failed lookup changes nothing about the answer.
      const caseId = (await opts.caseResolver?.(req).catch(() => undefined)) ?? undefined;
      describeDenial(refusal, { resourceType: resource, attempted: action, caseId });
      throw refusal;
    }

    // Case-level access check when a resolver is provided. A record whose case cannot be
    // established is refused, not waved through.
    if (opts.caseResolver) {
      const caseId = await opts.caseResolver(req);
      if (!caseId) {
        throw AppError.notFound(404, 'The case this request is about was not found.');
      }
      const sessionUser = req.session?.user as Record<string, unknown>;
      const caseUser: CaseUser = {
        id: userId,
        role,
        policeStationId: sessionUser?.['policeStationId'] as string | undefined,
      };
      try {
        await requireCaseAccess(caseUser, caseId, action);
      } catch (error) {
        describeDenial(error, { resourceType: resource, attempted: action, caseId });
        throw error;
      }
    }

    next();
  });
  
  // Tag for route registry testing
  (mw as any).__permission = `${resource}:${action}`;
  return mw;
}

/**
 * Warrant gate — enforces ledger-based warrant for sensitive operations.
 * Apply this to specific routes instead of embedding it in requirePermission.
 */
export function requireWarrant(resource: string) {
  return asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
    const { userId } = extractUser(req);
    // The case in the path, which is the case the handler acts on. A case id in the body or
    // query would let the caller borrow another case's warrant.
    const caseId = (req.params.caseId ?? req.params.id) as string | undefined;
    if (!caseId) {
      throw AppError.badRequest(400, `A valid caseId is required to verify warrants for ${resource}.`);
    }
    const { requireWarrantAccess } = await import('../ledger/warrant-verification.service.js');
    await requireWarrantAccess(caseId, resource, userId);
    next();
  });
}
