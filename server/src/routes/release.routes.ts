/** Releases of packages to public prosecutors: the side of the case, and the one page of the prosecutor. */
import { Router } from 'express';
import type { Request } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { sessionUser } from '../auth/session-user.js';
import { releaseBody, withdrawReleaseBody } from '../case-export/release.schemas.js';
import { openReleased, releasedTo, releasePackage, releasesOf, withdrawRelease } from '../case-export/release.service.js';
import { noteAuditCase, withAudit } from '../middleware/audit.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { rateLimitSensitive } from '../middleware/perimeter.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { asyncHandler } from '../utils/async-handler.js';

export const caseReleaseRouter = Router();
caseReleaseRouter.use(requireAuth);

const caseOf = (req: Request) => req.params.id as string;
const releaseOf = (req: Request) => req.params.releaseId as string;
const ofPath = { caseResolver: async (req: Request) => (noteAuditCase(req, caseOf(req)), caseOf(req)) };

caseReleaseRouter.get('/:id/releases', withAudit('READ', 'package-release'), requirePermission('packageRelease', 'read', ofPath), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Packages released to prosecutors', await releasesOf(caseOf(req)));
}));

caseReleaseRouter.post('/:id/export/:exportId/releases', rateLimitSensitive, withAudit('EXPORT', 'package-release', (req) => req.params.exportId as string), requireStepUpMfa, requirePermission('packageRelease', 'write', ofPath), asyncHandler(async (req, res) => {
  const made = await releasePackage(caseOf(req), req.params.exportId as string, sessionUser(req).id, releaseBody.parse(req.body ?? {}));
  AppResponse.created(res, 'Released. The prosecutor finds it after signing in.', made);
}));

caseReleaseRouter.post('/:id/releases/:releaseId/withdraw', withAudit('EXPORT', 'package-release', releaseOf), requireStepUpMfa, requirePermission('packageRelease', 'write', ofPath), asyncHandler(async (req, res) => {
  await withdrawRelease(caseOf(req), releaseOf(req), sessionUser(req).id, withdrawReleaseBody.parse(req.body ?? {}).reason);
  AppResponse.ok(res, 'Withdrawn. The prosecutor can no longer open it.', { id: releaseOf(req) });
}));

export const releasedPackageRouter = Router();
releasedPackageRouter.use(requireAuth);

releasedPackageRouter.get('/', withAudit('READ', 'package-release'), requirePermission('releasedPackage', 'read'), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Released to you', await releasedTo(sessionUser(req).id));
}));

// Signed in, with a fresh code, by the one it was released to. There is no link that works without that.
releasedPackageRouter.get('/:id/download', rateLimitSensitive, withAudit('EXPORT', 'package-release'), requireStepUpMfa, requirePermission('releasedPackage', 'read'), asyncHandler(async (req, res) => {
  const { bytes, sha256, caseId } = await openReleased(req.params.id as string, sessionUser(req).id);
  noteAuditCase(req, caseId);
  res.attachment(`released-package-${req.params.id as string}.zip`);
  res.set({ 'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Package-Sha256': sha256 });
  res.send(bytes);
}));
