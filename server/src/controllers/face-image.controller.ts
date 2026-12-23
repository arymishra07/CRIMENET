/**
 * One face cut out of its photograph, under the same visible watermark as any page of evidence.
 */
import { createHash } from 'crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import prisma from '../lib/db.js';
import { audit } from '../audit/audit.service.js';
import { sessionUser } from '../auth/session-user.js';
import { buildWatermarkText, renderTile } from '../dlp/watermark.service.js';
import { withWorkingCopy } from '../evidence/copies/working-copy.js';
import { assertMayOpen, SCAN_FIELDS } from '../evidence/scan-state.js';
import { AppError } from '../types/app-error.js';

const box = z.tuple([z.number(), z.number(), z.number(), z.number()]);
const signedIn = z.object({
  session: z.object({ id: z.string().optional() }).optional(),
  user: z.object({ name: z.string(), email: z.string() }),
});

export async function sendFaceImage(req: Request, res: Response): Promise<void> {
  const user = sessionUser(req);
  const face = await prisma.faceEmbedding.findUnique({
    where: { id: String(req.params.id) },
    select: {
      boundingBox: true,
      evidenceFile: {
        select: {
          id: true,
          caseId: true,
          ...SCAN_FIELDS,
          case: { select: { classification: true, policeStation: { select: { name: true } } } },
        },
      },
    },
  });
  const crop = box.safeParse(face?.boundingBox);
  if (!face || !crop.success) throw AppError.notFound(404, 'There is no picture for this face.');
  const file = face.evidenceFile;
  assertMayOpen(file);

  await audit.record({
    action: 'EVIDENCE_VIEW',
    actorType: 'USER',
    outcome: 'SUCCESS',
    userId: user.id,
    caseId: file.caseId,
    resourceType: 'EVIDENCE',
    resourceId: file.id,
    metadata: { faceId: req.params.id },
  });

  const who = signedIn.parse(req.session);
  const image = await withWorkingCopy(file.id, (copy) => renderTile({
    ...copy,
    page: 1,
    classification: file.case.classification,
    crop: crop.data,
    watermarkText: buildWatermarkText({
      userName: who.user.name,
      userEmail: who.user.email,
      stationName: file.case.policeStation?.name ?? 'Unknown Station',
      sessionShort: (who.session?.id ?? 'unknown').slice(0, 8),
      ipHash: createHash('sha256').update(req.ip ?? '').digest('hex').slice(0, 8),
    }),
  }));

  res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  res.send(image);
}
