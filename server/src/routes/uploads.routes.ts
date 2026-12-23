/** The one page of an account that may only hand files in. The files themselves go to POST /api/evidence/cases/:caseId. */
import { Router } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { sessionUser } from '../auth/session-user.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { casesToUploadTo, ownReceipts } from '../uploads/upload-receipts.js';
import { asyncHandler } from '../utils/async-handler.js';

export const uploadsRouter = Router();

uploadsRouter.use(requireAuth);

uploadsRouter.get('/cases', withAudit('READ', 'upload-receipt'), requirePermission('uploadReceipt', 'read'), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Cases you can upload to', await casesToUploadTo(sessionUser(req).id));
}));

uploadsRouter.get('/receipts', withAudit('READ', 'upload-receipt'), requirePermission('uploadReceipt', 'read'), asyncHandler(async (req, res) => {
  AppResponse.ok(res, 'Your uploads', await ownReceipts(sessionUser(req).id));
}));
