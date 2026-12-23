/** Recordings, mounted beside the evidence routes under /api/evidence. */
import { Router } from 'express';
import { requirePermission } from '../auth/rbac.middleware.js';
import { getPlayingCopy } from '../controllers/playing-copy.controller.js';
import { addClockCorrection, getMedia, getMediaView, reviewFrameLink, searchFrames } from '../controllers/media.controller.js';
import { caseIdOfEvidence } from '../evidence/evidence-access.js';
import { caseIdOfLink } from '../evidence/media/frame-match.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { asyncHandler } from '../utils/async-handler.js';

export const mediaRouter = Router();
mediaRouter.use(requireAuth);

const ofFile = { caseResolver: (req: { params: Record<string, unknown> }) => caseIdOfEvidence(req.params.id as string) };

mediaRouter.get('/:id/media',
  withAudit('READ', 'evidence'),
  requirePermission('evidence', 'read', ofFile),
  asyncHandler(getMedia),
);

// The role only: a grant may cover this one file, which the handler checks, as for a page.
mediaRouter.get('/:id/media/view',
  withAudit('EVIDENCE_VIEW_TILE', 'evidence'),
  requirePermission('evidence', 'read'),
  asyncHandler(getMediaView),
);

// For officers of the case only. A grant for one file counts its views, and playing cannot be counted, so it opens pictures.
mediaRouter.get('/:id/media/playing-copy',
  withAudit('EVIDENCE_VIEW_TILE', 'evidence'),
  requirePermission('evidence', 'read', ofFile),
  asyncHandler(getPlayingCopy),
);

mediaRouter.post('/:id/media/clock-corrections',
  withAudit('WRITE', 'evidence'),
  requirePermission('evidence', 'upload', ofFile),
  asyncHandler(addClockCorrection),
);

mediaRouter.post('/:id/media/frame-candidates',
  withAudit('WRITE', 'evidence'),
  requirePermission('evidence', 'startCheck', ofFile),
  asyncHandler(searchFrames),
);

mediaRouter.post('/media-links/:linkId/review',
  withAudit('WRITE', 'media_frame_link', (req) => req.params.linkId as string),
  requirePermission('evidence', 'upload', { caseResolver: (req) => caseIdOfLink(req.params.linkId as string) }),
  asyncHandler(reviewFrameLink),
);
