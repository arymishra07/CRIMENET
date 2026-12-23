import { Router, type Request } from 'express';
import multer from 'multer';
import { withAudit } from '../middleware/audit.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { rateLimitSensitive } from '../middleware/perimeter.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import * as faceController from '../controllers/face-recognition.controller.js';
import { sendFaceImage } from '../controllers/face-image.controller.js';
import prisma from '../lib/db.js';
import { limitFaceSearchScope } from '../auth/face-scope.middleware.js';

export const faceRecognitionRouter = Router();

faceRecognitionRouter.use(requireAuth);

// The case comes from the face's own photograph, never from the request body.
async function faceCaseResolver(req: Request): Promise<string | null> {
  const face = await prisma.faceEmbedding.findUnique({
    where: { id: String(req.params.id) },
    select: { evidenceFile: { select: { caseId: true } } },
  });
  return face?.evidenceFile.caseId ?? null;
}

faceRecognitionRouter.get('/case/:caseId',
  withAudit('READ', 'face-recognition'),
  requirePermission('face', 'decide', { caseResolver: async (req) => String(req.params.caseId) }),
  asyncHandler(faceController.listFaces),
);

faceRecognitionRouter.get('/:id/image',
  withAudit('READ', 'face-recognition'),
  requirePermission('evidence', 'read', { caseResolver: faceCaseResolver }),
  asyncHandler(sendFaceImage),
);

faceRecognitionRouter.post('/:id/confirm',
  withAudit('FACE_MATCH_CONFIRM', 'face-recognition'),
  requirePermission('face', 'decide', { caseResolver: faceCaseResolver }),
  asyncHandler(faceController.confirmFaceMatch),
);

faceRecognitionRouter.post('/:id/reject',
  withAudit('FACE_MATCH_REJECT', 'face-recognition'),
  requirePermission('face', 'decide', { caseResolver: faceCaseResolver }),
  asyncHandler(faceController.rejectFaceMatch),
);

const upload = multer({ defParamCharset: 'utf8', storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// No case resolver: a search is scoped to a station, not to a case. The permission is checked
// before the upload is read.
faceRecognitionRouter.post('/search',
  requirePermission('face', 'search'),
  rateLimitSensitive,
  upload.single('image'),
  limitFaceSearchScope,
  asyncHandler(faceController.searchFaces),
);
