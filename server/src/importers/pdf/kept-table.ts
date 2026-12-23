/** The table found in a PDF when it was read. It is kept with the file and carries a fingerprint like every other result. */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import prisma from '../../lib/db.js';
import { downloadAsBuffer } from '../../storage/object-store.js';
import { AppError } from '../../types/app-error.js';
import { createAndAnchorArtifact } from '../../utils/artifact.js';
import { openRows } from '../good-rows.js';
import type { OpenedTable } from '../table.js';
import type { PdfTable } from './build-table.js';

const KIND = 'TABLE_ROWS';
const kept = z.object({ notes: z.array(z.string()), rows: z.array(z.object({ row: z.number(), page: z.number().optional(), cells: z.array(z.string()) })) });

export async function keepPdfTable(evidenceFileId: string, table: PdfTable | null): Promise<void> {
  if (table) await createAndAnchorArtifact(evidenceFileId, KIND, JSON.stringify({ notes: table.notes, rows: table.rows }), 'pdf-table', '1.0');
  await prisma.evidenceFile.update({ where: { id: evidenceFileId }, data: { foundTable: table?.fileType ?? null } });
}

async function whyNone(evidenceFileId: string): Promise<string> {
  const pages = await prisma.evidencePage.findMany({ where: { evidenceFileId }, select: { textCheck: true } });
  if (pages.length === 0) return 'This PDF has not been read yet, so its table is not known. Try again when it has been.';
  const isScan = pages.every(({ textCheck }) => (textCheck as { notCompared?: string } | null)?.notCompared === 'no_text');
  return isScan
    ? 'The pages of this PDF are pictures, and a table is only taken from text: a misread digit in an amount would not be noticed. Ask for the statement as an Excel or CSV file, or as a PDF made by the bank itself.'
    : 'No table with days and amounts was found in the text of this PDF. If it was read before tables were looked for, have it read again.';
}

interface ReadPdfFile { id: string; detectedMimeType: string | null; processingStatus: string; sourceType: string | null; suggestedSourceType: string | null; foundTable: string | null }

/** For a PDF that is a statement or a call list, but has no rows to give: why not. Null for any other file. */
export async function noTableNote(file: ReadPdfFile): Promise<string | null> {
  const isRead = ['COMPLETED', 'NEEDS_REVIEW'].includes(file.processingStatus);
  const isList = ['CDR', 'BANK_STATEMENT'].includes(file.sourceType ?? file.suggestedSourceType ?? '');
  return file.detectedMimeType === 'application/pdf' && isRead && isList && !file.foundTable ? `Its rows cannot be imported. ${await whyNone(file.id)}` : null;
}

export async function keptPdfTable(evidenceFileId: string): Promise<OpenedTable> {
  const [file, artifact] = await Promise.all([
    prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: { foundTable: true } }),
    prisma.evidenceArtifact.findFirst({ where: { evidenceFileId, kind: KIND }, orderBy: { createdAt: 'desc' } }),
  ]);
  if (!file?.foundTable || !artifact) throw AppError.unprocessable(422, await whyNone(evidenceFileId));
  const bytes = await downloadAsBuffer(artifact.storageKey);
  if (createHash('sha256').update(bytes).digest('hex') !== artifact.sha256) {
    throw AppError.unprocessable(422, 'The table kept from this PDF was changed since it was read, so it is not used. Have the file read again.');
  }
  const { rows, notes } = kept.parse(JSON.parse(bytes.toString('utf8')));
  return openRows(rows, 'pdf', notes);
}
