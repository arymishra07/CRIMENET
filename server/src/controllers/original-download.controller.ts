/**
 * The file exactly as it was received, for the chain of custody. It holds every name and number, so it has a
 * permission of its own, a fresh code, a written reason, and a check that the bytes are still those received.
 */
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { audit } from '../audit/audit.service.js';
import { originalBodySchema } from '../case-export/export.schemas.js';
import { recordDownload } from '../dlp/download-budget.service.js';
import { fileToDownload } from '../dlp/guarded-download.js';
import { originalOf } from '../evidence/copies/working-copy.js';
import { downloadAsBuffer } from '../storage/object-store.js';
import { AppError } from '../types/app-error.js';

export async function downloadOriginal(req: Request, res: Response): Promise<void> {
  const { reason } = originalBodySchema.parse(req.body ?? {});
  const { evidence, user, receipt } = await fileToDownload(req);
  const bytes = await downloadAsBuffer((await originalOf(evidence)).storageKey);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const unchanged = sha256 === evidence.sha256Hash.toLowerCase();
  await audit.record({
    action: 'EVIDENCE_DOWNLOAD', actorType: 'USER', outcome: unchanged ? 'SUCCESS' : 'ERROR', userId: user.id, caseId: evidence.caseId, purpose: reason,
    resourceType: 'evidence', resourceId: evidence.id, metadata: { original: true, delivered: unchanged, sha256 },
  });
  if (!unchanged) throw AppError.conflict(409, 'The stored file no longer matches the fingerprint recorded when it was received. It was not handed out.');

  await recordDownload({ ...receipt, deliveredSha256: sha256, watermarkId: null, original: true, sizeBytes: BigInt(bytes.length) });
  res.attachment(evidence.originalFileName);
  // Never shown inside the browser: the file is whatever somebody uploaded.
  res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Original-Sha256': sha256 });
  res.send(bytes);
}
