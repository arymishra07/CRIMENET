/**
 * Case Access Resolution Service (P04 authz v2).
 *
 * resolveCaseAccess(user, caseId, action) answers: is this user allowed to
 * perform `action` on this specific case?
 *
 * Resolution order:
 *   1. ADMIN — denied unless ADMIN_CASE_ACCESS env flag is set.
 *   2. UPLOADER — may add a file to a case they are assigned to, nothing else.
 *   3. Every role that is not in CASE_ROLES — always denied for case content.
 *   4. SUPERVISOR / STATION_HEAD — station-scope match, UNLESS the case is RESTRICTED
 *      (then needs explicit CaseAssignment).
 *   5. INSPECTOR / ANALYST / FORENSIC_EXPERT — CaseAssignment required
 *      (active, non-expired, non-revoked).
 *   6. BreakGlassGrant — last resort; creates BREAK_GLASS audit entry.
 *
 * An UPLOAD_ONLY assignment never opens a case, whatever the account has become since.
 */

import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { logAuditAction } from '../audit/audit.service.js';
import { env } from '../env.js';
import { CASE_ROLES, leadsStation, type Role } from './policy/types.js';
import { memberOf, runs } from './case-member.js';

export interface CaseUser {
  id: string;
  role: Role;
  policeStationId?: string | null;
}

export interface CaseAccessResult {
  allowed: boolean;
  via: 'assignment' | 'supervisor-scope' | 'admin-flag' | 'break-glass' | 'denied';
  reason?: string;
}

/** What a VIEWER assignment or emergency access may do. Every other action is refused. */
const VIEW_ONLY_ACTIONS: ReadonlySet<string> = new Set(['read', 'readOwn', 'verify', 'search']);

/** The same answer whether the case does not exist or is somebody else's. */
async function mayHandIn(userId: string, caseId: string): Promise<CaseAccessResult> {
  const assignment = await prisma.caseAssignment.findFirst({ where: { caseId, userId, role: { not: 'VIEWER' }, ...runs() }, select: { id: true } });
  return assignment ? { allowed: true, via: 'assignment' } : { allowed: false, via: 'denied', reason: 'You are not assigned to a case with this ID.' };
}

export async function resolveCaseAccess(
  user: CaseUser,
  caseId: string,
  action: string,
): Promise<CaseAccessResult> {
  const { role } = user;

  // ADMIN: only if ADMIN_CASE_ACCESS=true
  if (role === 'ADMIN') {
    if (env.ADMIN_CASE_ACCESS) {
      return { allowed: true, via: 'admin-flag' };
    }
    return { allowed: false, via: 'denied', reason: 'ADMIN case content access is disabled' };
  }

  if (role === 'UPLOADER' && action === 'add') return mayHandIn(user.id, caseId);
  if (!CASE_ROLES.includes(role)) {
    return { allowed: false, via: 'denied', reason: `${role} cannot access case content` };
  }

  // Fetch the case to check classification + station
  const caseRecord = await prisma.case.findUnique({
    where: { id: caseId },
    select: { id: true, policeStationId: true, classification: true },
  });
  if (!caseRecord) {
    // Case not found — throw 404 here so the caller gets a clean error
    throw AppError.notFound(404, `Case ${caseId} not found`);
  }

  // SUPERVISOR and STATION_HEAD: station-scope, except RESTRICTED cases
  if (leadsStation(role)) {
    if (caseRecord.classification !== 'RESTRICTED') {
      if (user.policeStationId && caseRecord.policeStationId === user.policeStationId) {
        return { allowed: true, via: 'supervisor-scope' };
      }
    }
    // RESTRICTED — fall through to assignment check
  }

  // Check active CaseAssignment
  const assignment = await prisma.caseAssignment.findFirst({ where: { caseId, ...memberOf(user.id) } });
  if (assignment) {
    if (assignment.role === 'VIEWER' && !VIEW_ONLY_ACTIONS.has(action)) {
      return { allowed: false, via: 'denied', reason: 'Your assignment to this case is read-only' };
    }
    return { allowed: true, via: 'assignment' };
  }

  // Check BreakGlassGrant (last resort)
  const breakGlass = await prisma.breakGlassGrant.findFirst({
    where: {
      caseId,
      userId: user.id,
      expiresAt: { gt: new Date() },
    },
  });
  if (breakGlass) {
    if (!VIEW_ONLY_ACTIONS.has(action)) {
      return { allowed: false, via: 'denied', reason: 'Emergency access is view only' };
    }
    // Audit every access via break-glass; no audit record, no access.
    await logAuditAction({
      userId: user.id,
      action: 'BREAK_GLASS',
      resourceType: 'case',
      resourceId: caseId,
      metadata: { grantId: breakGlass.id, expiresAt: breakGlass.expiresAt },
    });
    return { allowed: true, via: 'break-glass' };
  }

  return { allowed: false, via: 'denied', reason: 'No active case assignment found' };
}

/**
 * Asserts case access or throws 403. Call from middleware/controller.
 */
export async function requireCaseAccess(
  user: CaseUser,
  caseId: string,
  action: string,
): Promise<void> {
  const result = await resolveCaseAccess(user, caseId, action);
  if (!result.allowed) {
    throw AppError.forbidden(403, result.reason ?? 'Access to this case is denied');
  }
}

/**
 * Returns a Prisma `where` clause scoping a list query to cases the user
 * can see. Used by getCases(), listCandidates(), semantic search, etc.
 */
export async function buildCaseScope(user: CaseUser): Promise<Record<string, unknown>> {
  const { role } = user;

  if (role === 'ADMIN' && env.ADMIN_CASE_ACCESS) return {}; // all cases
  if (!CASE_ROLES.includes(role)) return { id: '__never__' }; // no case content ever

  const assignedCaseIds = await prisma.caseAssignment.findMany({ where: memberOf(user.id), select: { caseId: true } });
  // Also include active break-glass grants
  const breakGlassCaseIds = await prisma.breakGlassGrant.findMany({
    where: { userId: user.id, expiresAt: { gt: new Date() } },
    select: { caseId: true },
  });
  const ids = [
    ...assignedCaseIds.map((a) => a.caseId),
    ...breakGlassCaseIds.map((b) => b.caseId),
  ];
  if (leadsStation(role)) {
    return {
      OR: [
        // Station-scoped non-restricted
        { policeStationId: user.policeStationId ?? '__none__', classification: { not: 'RESTRICTED' } },
        // Any assigned case (including RESTRICTED)
        { id: { in: ids } },
      ],
    };
  }
  // INSPECTOR, ANALYST, FORENSIC_EXPERT — assignment-scoped only
  return { id: { in: ids } };
}
