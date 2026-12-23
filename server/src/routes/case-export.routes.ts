/** Exports of a case: a preview, the request, its approval by a second officer, and how it ends. */
import { Router } from 'express';
import type { Request } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { sessionUser } from '../auth/session-user.js';
import { createCaseExport } from '../case-export/case-export.service.js';
import { approveExport, closeExport, listExports, previewExport, requestExport } from '../case-export/export-approval.service.js';
import { exportBodySchema, exportCloseBodySchema, exportPreviewBodySchema } from '../case-export/export.schemas.js';
import { isRoutine } from '../case-export/package-build.js';
import { noteAuditCase, withAudit } from '../middleware/audit.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { rateLimitSensitive } from '../middleware/perimeter.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { asyncHandler } from '../utils/async-handler.js';

export const caseExportRouter = Router();

caseExportRouter.use(requireAuth);

const caseOf = (req: Request) => req.params.id as string;
const exportOf = (req: Request) => req.params.exportId as string;
/** The case is also named in the audit entry, whatever the answer is. */
const ofPath = { caseResolver: async (req: Request) => (noteAuditCase(req, caseOf(req)), caseOf(req)) };

caseExportRouter.post('/:id/export', rateLimitSensitive, withAudit('EXPORT', 'case-export'), requireStepUpMfa, requirePermission('case', 'export', ofPath), asyncHandler(async (req, res) => {
  const user = sessionUser(req);
  const { filters, reason } = exportBodySchema.parse(req.body ?? {});
  if (!(await isRoutine(caseOf(req)))) {
    const record = await requestExport(caseOf(req), user.id, filters?.evidenceIds, reason);
    return AppResponse.created(res, 'Asked for. A second officer has to approve it before the package is made.', record);
  }
  return AppResponse.created(res, 'The package is ready.', await createCaseExport(caseOf(req), user.id, filters ?? {}));
}));

caseExportRouter.get('/:id/exports', withAudit('READ', 'case-export'), requirePermission('case', 'export', ofPath), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Exports of this case', await listExports(caseOf(req), sessionUser(req)));
}));

caseExportRouter.post('/:id/export/preview', rateLimitSensitive, withAudit('READ', 'case-export'), requirePermission('case', 'export', ofPath), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'What the package would hold. Nothing is stored.', await previewExport(caseOf(req), exportPreviewBodySchema.parse(req.body ?? {})));
}));

caseExportRouter.post('/:id/export/:exportId/approve', rateLimitSensitive, withAudit('EXPORT', 'case-export', exportOf), requireStepUpMfa, requirePermission('case', 'exportSensitive', ofPath), asyncHandler(async (req, res) => {
  await approveExport(caseOf(req), exportOf(req), sessionUser(req));
  AppResponse.ok(res, 'Approved. The officer who asked can download the package.', { id: exportOf(req) });
}));

caseExportRouter.post('/:id/export/:exportId/refuse', withAudit('EXPORT', 'case-export', exportOf), requireStepUpMfa, requirePermission('case', 'exportSensitive', ofPath), asyncHandler(async (req, res) => {
  await closeExport(caseOf(req), exportOf(req), sessionUser(req), 'REFUSED', exportCloseBodySchema.parse(req.body ?? {}).reason);
  AppResponse.ok(res, 'Refused.', { id: exportOf(req) });
}));

caseExportRouter.post('/:id/export/:exportId/withdraw', withAudit('EXPORT', 'case-export', exportOf), requireStepUpMfa, requirePermission('case', 'export', ofPath), asyncHandler(async (req, res) => {
  await closeExport(caseOf(req), exportOf(req), sessionUser(req), 'WITHDRAWN', exportCloseBodySchema.parse(req.body ?? {}).reason);
  AppResponse.ok(res, 'Withdrawn.', { id: exportOf(req) });
}));
