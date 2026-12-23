/** Large recordings in parts, mounted beside the evidence routes. The same right on the same case as any upload, asked for on every request. */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requirePermission } from '../auth/rbac.middleware.js';
import {
  cancelRecordingUpload, finishRecordingUpload, getRecordingUpload, listRecordingUploads, putRecordingPart, startRecordingUpload,
} from '../controllers/recording-upload.controller.js';
import { caseIdOfUpload } from '../evidence/recording-upload/recording-upload.service.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';

export const recordingUploadRouter = Router();
recordingUploadRouter.use(requireAuth);

const startLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  keyGenerator: (req) => req.session.user.id,
  message: 'Too many evidence uploads. Please wait before uploading more.',
});
const ofCase = { caseResolver: async (req: { params: Record<string, unknown> }) => req.params.caseId as string };
const ofUpload = { caseResolver: (req: { params: Record<string, unknown> }) => caseIdOfUpload(req.params.uploadId as string) };
const idOf = (req: { params: Record<string, unknown> }) => req.params.uploadId as string;

recordingUploadRouter.post('/cases/:caseId/uploads',
  withAudit('EVIDENCE_UPLOAD', 'recording_upload'), startLimiter,
  requirePermission('evidence', 'add', ofCase),
  asyncHandler(startRecordingUpload),
);

recordingUploadRouter.get('/cases/:caseId/uploads',
  withAudit('READ', 'recording_upload'),
  requirePermission('evidence', 'add', ofCase),
  asyncHandler(listRecordingUploads),
);

recordingUploadRouter.get('/uploads/:uploadId',
  withAudit('READ', 'recording_upload', idOf),
  requirePermission('evidence', 'add', ofUpload),
  asyncHandler(getRecordingUpload),
);

// Not in the audit log part by part: one recording has hundreds. Its start and its end are, and so is a refused right.
recordingUploadRouter.put('/uploads/:uploadId/parts/:number',
  requirePermission('evidence', 'add', ofUpload),
  asyncHandler(putRecordingPart),
);

recordingUploadRouter.post('/uploads/:uploadId/finish',
  withAudit('EVIDENCE_UPLOAD', 'recording_upload', idOf),
  requirePermission('evidence', 'add', ofUpload),
  asyncHandler(finishRecordingUpload),
);

recordingUploadRouter.post('/uploads/:uploadId/cancel',
  withAudit('EVIDENCE_UPLOAD', 'recording_upload', idOf),
  requirePermission('evidence', 'add', ofUpload),
  asyncHandler(cancelRecordingUpload),
);
