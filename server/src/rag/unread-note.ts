/** An answer rests on the text of the case. What is not read yet, or could not be read, is not in it, and the answer says so. */
import { pagesText, unreadPages } from '../evidence/unread-pages.js';
import type { ProcessingStatus } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';

const MOST_NAMED = 5;
const WHY: Partial<Record<ProcessingStatus, string>> = {
  UPLOADED: 'not read yet', SCANNING: 'not read yet', QUEUED: 'not read yet', PROCESSING: 'not read yet', FAILED: 'could not be read', QUARANTINED: 'locked',
};

export async function endWithUnreadNote(caseId: string, answer: string): Promise<string> {
  const pages = await unreadPages({ caseId, isTripwire: false });
  const files = await prisma.evidenceFile.findMany({
    where: { caseId, isTripwire: false, OR: [{ id: { in: [...pages.keys()] } }, { processingStatus: { in: Object.keys(WHY) as ProcessingStatus[] } }] },
    select: { id: true, originalFileName: true, processingStatus: true }, orderBy: { uploadedAt: 'desc' },
  });
  if (files.length === 0) return answer;
  const named = files.slice(0, MOST_NAMED).map(({ id, originalFileName, processingStatus }) => {
    const why = WHY[processingStatus];
    return why ? `${originalFileName} (${why})` : `${originalFileName} (${pagesText(pages.get(id)!)} could not be read)`;
  });
  const more = files.length > MOST_NAMED ? ` and ${files.length - MOST_NAMED} more` : '';
  return `${answer}\n\nNot everything was read, so something can be missing in this answer: ${named.join('; ')}${more}.`;
}
