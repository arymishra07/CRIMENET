/**
 * Has the checks of one file made again: which files may be copies of it, and the times it carries. Nothing is read
 * from the file anew and nothing is decided. Reading a file again replaces what was read, and is a right of its own.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { assertMayOpen, SCAN_FIELDS } from './scan-state.js';

export const CHECK_REQUESTED = 'evidence.check-requested';

export async function startChecks(evidenceFileId: string): Promise<{ caseId: string }> {
  const file = await prisma.evidenceFile.findUnique({
    where: { id: evidenceFileId }, select: { caseId: true, detectedMimeType: true, ...SCAN_FIELDS },
  });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  assertMayOpen(file);
  await prisma.outboxEvent.create({
    data: { topic: CHECK_REQUESTED, status: 'PENDING', payload: { evidenceFileId, caseId: file.caseId, mimeType: file.detectedMimeType } },
  });
  return { caseId: file.caseId };
}
