import type { Request, Response } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit.service.js';
import { Role } from '../auth/policy/types.js';
import { detectAndEmbed } from '../face-recognition/face-service.client.js';
import { matchFace } from '../face-recognition/face-match.service.js';
import { AppResponse } from '../types/app-response.js';
import { AppError } from '../types/app-error.js';
import { confirmFace, listCaseFaces, rejectFace } from '../face-recognition/face-review.service.js';
import { sessionUser } from '../auth/session-user.js';

const caseParams = z.object({ caseId: z.string().min(1) });
const faceParams = z.object({ id: z.string().min(1) });
const confirmBody = z.object({ personId: z.string().min(1) });
const rejectBody = z.object({ personId: z.string().min(1).optional() });

export async function listFaces(req: Request, res: Response): Promise<void> {
  const { caseId } = caseParams.parse(req.params);
  AppResponse.ok(res, 'Faces found in this case.', await listCaseFaces(sessionUser(req), caseId));
}

export async function confirmFaceMatch(req: Request, res: Response): Promise<void> {
  const { id } = faceParams.parse(req.params);
  const { personId } = confirmBody.parse(req.body ?? {});
  await confirmFace(sessionUser(req), id, personId);
  AppResponse.ok(res, 'Face confirmed.', { success: true });
}

export async function rejectFaceMatch(req: Request, res: Response): Promise<void> {
  const { id } = faceParams.parse(req.params);
  const { personId } = rejectBody.parse(req.body ?? {});
  await rejectFace(sessionUser(req), id, personId);
  AppResponse.ok(res, 'Decision saved.', { success: true });
}

/** `CASE` and `DISTRICT` searches are not implemented, so they are refused, never widened. */
const searchSchema = z
  .object({
    scope: z.enum(['STATION', 'STATE']).default('STATION'),
    reasonCode: z.string().trim().min(1).max(200).optional(),
  })
  .refine((body) => body.scope === 'STATION' || body.reasonCode !== undefined, {
    message: 'Searching beyond your station requires a reasonCode',
    path: ['reasonCode'],
  });

const searcherSchema = z.object({
  id: z.string().min(1),
  role: z.enum(Role),
  policeStationId: z.string().nullish(),
});

export async function searchFaces(req: Request, res: Response): Promise<void> {
  const user = searcherSchema.parse(req.session?.user);

  if (!req.file) {
    throw AppError.badRequest(400, 'Image file is required');
  }
  if (!req.file.mimetype.startsWith('image/')) {
    throw AppError.badRequest(400, 'The uploaded file must be an image');
  }

  const { scope, reasonCode } = searchSchema.parse(req.body ?? {});
  if (scope === 'STATION' && !user.policeStationId) {
    throw AppError.forbidden(403, 'Your account has no police station, so a station search is not possible.');
  }
  const searchStationId = scope === 'STATION' ? user.policeStationId : null;

  const { faces } = await detectAndEmbed(req.file.buffer, req.file.originalname || 'image', req.file.mimetype);

  const record = (outcome: 'SUCCESS' | 'ERROR', matches: Array<{ face: number; personId: string; score: number }>) =>
    audit.record({
      action: 'FACE_SEARCH',
      actorType: 'USER',
      outcome,
      userId: user.id,
      purpose: reasonCode,
      resourceType: 'STATION',
      resourceId: user.policeStationId ?? undefined,
      metadata: { scope, reasonCode, facesFound: faces.length, matches },
    });

  const results = [];
  try {
    for (const face of faces) {
      const candidates = await matchFace(face.embedding, user.role, searchStationId);
      results.push({
        bbox: face.bbox,
        qualityScore: face.quality_score,
        restored: face.restored,
        matches: candidates.map((c) => ({
          personId: c.person.id,
          fullName: c.person.fullName,
          similarity: c.score,
        })),
      });
    }
  } catch (error) {
    await record('ERROR', []);
    throw error;
  }

  // Recorded before the answer is sent: if the audit write fails, nothing is disclosed.
  await record(
    'SUCCESS',
    results.flatMap(({ matches }, face) => matches.map((m) => ({ face, personId: m.personId, score: m.similarity }))),
  );

  AppResponse.ok(res, faces.length === 0 ? 'No faces detected' : 'Investigative lead only', { faces: results });
}
