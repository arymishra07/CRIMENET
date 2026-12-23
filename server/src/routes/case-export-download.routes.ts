import { Router } from 'express';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { downloadStream } from '../storage/object-store.js';
import { sessionUser } from '../auth/session-user.js';
import { packageToDownload } from '../case-export/export-approval.service.js';

export const caseExportDownloadRouter = Router();

caseExportDownloadRouter.use(requireAuth);

// GET /api/cases/:id/export/:exportId/download — the signed ZIP itself
caseExportDownloadRouter.get('/:id/export/:exportId/download',
  withAudit('EXPORT', 'case-export', (req) => req.params.exportId as string),
  requireStepUpMfa,
  requirePermission('case', 'export', { caseResolver: (req) => Promise.resolve(req.params.id as string) }),
  asyncHandler(async (req, res) => {
    // The export must belong to the case that was authorised above. An approval given before does not outlive the rights.
    const record = await packageToDownload(req.params.id as string, req.params.exportId as string, sessionUser(req));
    const stream = await downloadStream(record.storageKey);
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="case-export-${record.id}.zip"`,
      'Cache-Control': 'no-store',
    });
    stream.on('error', (err) => res.destroy(err));
    stream.pipe(res);
  }),
);
