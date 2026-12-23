import { withAudit } from '../middleware/audit.middleware.js';
/**
 * Evidence routes — all endpoints under /api/evidence.
 * P04: evidence:add permission + case-level access check.
 * X2: preview/download replaced with secure viewer (viewer-session, tile,
 *     download-working-copy). No presigned S3 URLs reach the browser.
 */
import { Router, type Request } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { uploadSingleFile } from '../middleware/upload.middleware.js';
import {
  uploadEvidenceCases,
  getEvidenceCases,
  getEvidenceDetails,
  verifyEvidence,
  getViewerSession,
  getTile,
  downloadWorkingCopy,
  rescanEvidenceFile,
} from '../controllers/evidence.controller.js';
import { importCommitController, importPreviewController } from '../controllers/import.controller.js';
import { downloadOriginal } from '../controllers/original-download.controller.js';
import { unlockPdf } from '../controllers/unlock-pdf.controller.js';
import { requireStepUpMfa } from '../middleware/mfa.middleware.js';
import rateLimit from 'express-rate-limit';
import { caseIdOfEvidence } from '../evidence/evidence-access.js';
import { hideNames } from '../sensitive/shown-names.js';

export const evidenceRouter = Router();

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  // Per officer: one address can be a whole station. requireAuth has already run.
  keyGenerator: (req) => req.session.user.id,
  message: 'Too many evidence uploads. Please wait before uploading more.',
});

const downloadLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute window
  limit: 10,
  message: 'Too many download requests. Please wait before downloading more.',
  // Use session user id as the key so limits are per-user, not per-IP.
  // Falls back to ip for anonymous requests (should not happen on authed routes).
  keyGenerator: (req) => {
    const userId = (req as any).session?.user?.id;
    return typeof userId === 'string' ? userId : 'anon';
  },
  skip: (req) => {
    // Only apply to authenticated users — requireAuth already ran
    return !((req.session as any)?.user?.id);
  },
});

evidenceRouter.use(requireAuth);

/** The name of a file, and what was read out of it, can hold the name of a protected person. The picture of a page cannot be masked. */
const caseOfFile = (req: Request) => caseIdOfEvidence(req.params.id as string);
const withoutNames = hideNames(caseOfFile);

evidenceRouter.post('/cases/:caseId',
  withAudit('EVIDENCE_UPLOAD', 'evidence'), uploadLimiter,
  requirePermission('evidence', 'add', {
    caseResolver: (req) => Promise.resolve(req.params.caseId as string),
  }),
  asyncHandler(uploadEvidenceCases),
);

evidenceRouter.get('/cases/:caseId',
  withAudit('READ', 'evidence'),
  requirePermission('evidence', 'read', {
    caseResolver: (req) => Promise.resolve(req.params.caseId as string),
  }),
  hideNames((req) => Promise.resolve(req.params.caseId as string)),
  asyncHandler(getEvidenceCases),
);

// These four take the role only. Which file it is, and whether an officer of another station was
// granted it, is settled in the handler: a case check here would refuse every such grant.
evidenceRouter.get('/:id',
  withAudit('READ', 'evidence'),
  requirePermission('evidence', 'read'),
  withoutNames,
  asyncHandler(getEvidenceDetails),
);

// X2: Secure viewer — issues a single-use viewer token; no bytes leave here
evidenceRouter.get('/:id/viewer-session',
  withAudit('EVIDENCE_VIEW', 'evidence'),
  requirePermission('evidence', 'read'),
  withoutNames,
  asyncHandler(getViewerSession),
);

// X2: Tile streaming — consumes viewer token, returns watermarked PNG
evidenceRouter.get('/:id/tile/:page',
  withAudit('EVIDENCE_VIEW_TILE', 'evidence'),
  requirePermission('evidence', 'read'),
  asyncHandler(getTile),
);

// X2: Download working copy — watermarked, budgeted, receipt-anchored
evidenceRouter.get('/:id/download-working-copy',
  withAudit('EVIDENCE_DOWNLOAD', 'evidence'),
  requirePermission('evidence', 'download'),
  downloadLimiter,
  asyncHandler(downloadWorkingCopy),
);

// The untouched original: its own permission, a fresh code and a written reason
evidenceRouter.post('/:id/original',
  withAudit('EVIDENCE_DOWNLOAD', 'evidence'),
  requireStepUpMfa,
  requirePermission('evidence', 'downloadOriginal'),
  downloadLimiter,
  asyncHandler(downloadOriginal),
);

evidenceRouter.post('/:id/verify',
  withAudit('EVIDENCE_VERIFY', 'evidence'),
  requirePermission('evidence', 'verify', {
    caseResolver: (req) => caseIdOfEvidence(req.params.id as string),
  }),
  asyncHandler(verifyEvidence),
);

evidenceRouter.post('/:id/scan',
  withAudit('WRITE', 'evidence'),
  requirePermission('evidence', 'upload', {
    caseResolver: (req) => caseIdOfEvidence(req.params.id as string),
  }),
  asyncHandler(rescanEvidenceFile),
);

evidenceRouter.post('/:id/reprocess',
  withAudit('WRITE', 'evidence'),
  requirePermission('evidence', 'upload', {
    caseResolver: async (req) => {
      const prisma = (await import('../lib/db.js')).default;
      const file = await prisma.evidenceFile.findUnique({ where: { id: req.params.id as string }, select: { caseId: true } });
      return file?.caseId;
    }
  }),
  asyncHandler(async (req, res) => {
    const { reprocessEvidence } = await import('../controllers/evidence.controller.js');
    return reprocessEvidence(req, res);
  })
);

// A PDF with a password is opened once and then read
evidenceRouter.post('/:id/unlock',
  withAudit('WRITE', 'evidence'),
  requirePermission('evidence', 'upload', {
    caseResolver: (req) => caseIdOfEvidence(req.params.id as string),
  }),
  asyncHandler(unlockPdf),
);

evidenceRouter.get('/:id/timeline',
  withAudit('READ', 'evidence'),
  requirePermission('evidence', 'read', {
    caseResolver: async (req) => {
      const prisma = (await import('../lib/db.js')).default;
      const file = await prisma.evidenceFile.findUnique({ where: { id: req.params.id as string }, select: { caseId: true } });
      return file?.caseId;
    }
  }),
  withoutNames,
  asyncHandler(async (req, res) => {
    const { getEvidenceTimeline } = await import('../controllers/evidence.controller.js');
    return getEvidenceTimeline(req, res);
  })
);

evidenceRouter.post('/:id/import/preview',
  withAudit('READ', 'evidence'),
  requirePermission('evidence', 'read', {
    caseResolver: async (req) => {
      const prisma = (await import('../lib/db.js')).default;
      const file = await prisma.evidenceFile.findUnique({ where: { id: req.params.id as string }, select: { caseId: true } });
      return file?.caseId;
    }
  }),
  hideNames(caseOfFile, 'ALL'),
  importPreviewController,
);

evidenceRouter.post('/:id/import/commit',
  withAudit('WRITE', 'evidence'),
  requirePermission('evidence', 'upload', {
    caseResolver: async (req) => {
      const prisma = (await import('../lib/db.js')).default;
      const file = await prisma.evidenceFile.findUnique({ where: { id: req.params.id as string }, select: { caseId: true } });
      return file?.caseId;
    }
  }),
  hideNames(caseOfFile, 'ALL'),
  importCommitController,
);
