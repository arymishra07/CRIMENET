/** Looks through the text a reader found for the printed FIR form or the title of a complaint, and keeps what came of it. Rules only, no model. */
import { linesOf } from '../finance/page-layout.js';
import type { FirStanding, Prisma } from '../generated/prisma/client.js';
import { hasTextReader } from '../inngest/pipelines/reader-for.js';
import prisma from '../lib/db.js';
import type { PageCheck } from '../parsers/pdf/compare-readings.js';
import { hasComplaintTitle } from '../parsers/pdf/complaint-title.js';
import { isFirForm } from '../parsers/pdf/fir-form.js';
import { AppError } from '../types/app-error.js';
import type { WordPlace } from './source-place.js';
import { whatFileIs, type JudgedFile, type WhatFile } from './what-file-is.js';

const READ = ['COMPLETED', 'NEEDS_REVIEW'];
const BATCH = 20;

type Db = Pick<Prisma.TransactionClient, 'caseNarrativeEmbedding' | 'evidencePage' | 'evidenceFile'>;

async function lookThrough(ids: string[], db: Db): Promise<Map<string, FirStanding>> {
  const inFiles = { where: { evidenceFileId: { in: ids } } };
  const [parts, pages] = await Promise.all([
    db.caseNarrativeEmbedding.findMany({ ...inFiles, orderBy: { chunkIndex: 'asc' }, select: { evidenceFileId: true, textSnippet: true, page: true } }),
    db.evidencePage.findMany({ ...inFiles, orderBy: { page: 'asc' }, select: { evidenceFileId: true, page: true, words: true, textCheck: true } }),
  ]);
  return new Map(ids.map((id) => {
    const own = pages.filter((page) => page.evidenceFileId === id);
    const texts = [
      ...parts.filter((part) => part.evidenceFileId === id).map(({ textSnippet, page }) => ({ page: page ?? 1, text: textSnippet })),
      ...own.map(({ page, words }) => ({ page, text: (words as Array<{ text: string }>).map(({ text }) => text).join(' ') })),
    ].filter(({ text }) => text.trim());
    // Lines as the text has them, and as the words stand on the page.
    const placed = own.filter(({ page }) => page === 1).map(({ words }) => linesOf({ page: 1, width: 0, height: 0, rotation: 0, words: words as unknown as WordPlace[] }).map((line) => line.map(({ text }) => text).join(' ')));
    const readings = [texts.filter(({ page }) => page === 1).flatMap(({ text }) => text.split('\n')), ...placed];
    const isForm = isFirForm(texts.map(({ text }) => text).join('\n')) || own.some(({ textCheck }) => (textCheck as PageCheck | null)?.isFir) || readings.some(hasComplaintTitle);
    // The title stands on the first page. Without its text, the rest of a file cannot show that it is no FIR.
    return [id, isForm ? 'FORM' : texts.some(({ page }) => page === 1) ? 'NOT_FORM' : 'NO_TEXT'];
  }));
}

/**
 * After a file was read. What was once seen to be the form stays so, and the word of an officer who knew of it is not
 * touched. One who said "not an FIR" before anything was found could not know: then the paper and the answer do not
 * agree, both stay on record, and an officer has to decide.
 */
export async function checkForFir(evidenceFileId: string): Promise<void> {
  const firStanding = (await lookThrough([evidenceFileId], prisma)).get(evidenceFileId)!;
  await prisma.evidenceFile.updateMany({
    where: { id: evidenceFileId, OR: [{ firStanding: null }, { firStanding: { in: ['NOT_FORM', 'NO_TEXT'] } }] }, data: { firStanding },
  });
  if (firStanding !== 'FORM') return;
  await prisma.evidenceFile.updateMany({
    // Answers from before this was kept say nothing about it, so they stand.
    where: { id: evidenceFileId, firStanding: 'SAID_NOT_FIR', firAnswers: { none: { OR: [{ formSeen: true }, { formSeen: null }] } } }, data: { firStanding },
  });
}

type Checked = JudgedFile & { id: string };

/** The files with what is known about them. One that was read before this was noted is looked through now, once. */
export async function withStandings<T extends Checked>(files: T[], db: Db = prisma): Promise<T[]> {
  const open = files.filter((file) => !file.firStanding && READ.includes(file.processingStatus) && hasTextReader(file.detectedMimeType));
  const found = new Map<string, FirStanding>();
  for (let at = 0; at < open.length; at += BATCH) {
    for (const [id, firStanding] of await lookThrough(open.slice(at, at + BATCH).map(({ id }) => id), db)) {
      await db.evidenceFile.updateMany({ where: { id, firStanding: null }, data: { firStanding } });
      found.set(id, firStanding);
    }
  }
  return found.size ? files.map((file) => ({ ...file, firStanding: found.get(file.id) ?? file.firStanding })) : files;
}

const whatIsKnown = async (file: Checked): Promise<WhatFile> => whatFileIs((await withStandings([file]))[0]!);

/** A file that only waits to be read is refused for now (409); any other needs an officer, or is an FIR (400). */
const refused = ({ kind, question, note }: WhatFile) =>
  (kind === 'EVIDENCE' && !question ? AppError.conflict(409, note!) : AppError.badRequest(400, note!));

/** For a page that shows a file and asks nothing of it. */
export const mayBeProof = async (file: Checked): Promise<boolean> => (await whatIsKnown(file)).mayProve;

/** Before a file is used as proof. */
export async function assertMayProve(file: Checked): Promise<void> {
  const what = await whatIsKnown(file);
  if (!what.mayProve) throw refused(what);
}

/** Before something else speaks for or against what a file says: evidence, or the complaint itself. */
export async function assertMayBeSpokenOf(file: Checked): Promise<void> {
  const what = await whatIsKnown(file);
  if (what.kind !== 'FIR' && !what.mayProve) throw refused(what);
}
