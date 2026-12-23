/** Pages of stored PDFs that nobody could read. Whatever was not found in such a file may stand there. */
import type { Prisma } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import type { NotCompared } from '../parsers/pdf/compare-readings.js';

const NOTHING_KNOWN: Array<NotCompared | null> = ['not_read', 'unreadable'];
export const isUnread = (reason: NotCompared | null): boolean => NOTHING_KNOWN.includes(reason);

/** Of a longer PDF only the first pages are read (limits.py of the document service). */
const READ_AT_MOST = 500;

/** Files with pages after the last one that is read. */
async function longerThanRead(evidenceFile: Prisma.EvidenceFileWhereInput): Promise<Array<{ id: string; last: number; pageCount: number }>> {
  const files = await prisma.evidenceFile.findMany({
    where: { AND: [evidenceFile, { detectedMimeType: 'application/pdf', pageCount: { gt: READ_AT_MOST } }] },
    select: { id: true, pageCount: true, pages: { select: { page: true }, orderBy: { page: 'desc' }, take: 1 } },
  });
  // A file whose reading has not ended has no pages yet, and is told apart by its state.
  return files.flatMap(({ id, pageCount, pages }) => (pages[0] ? [{ id, last: pages[0].page, pageCount: pageCount! }] : []));
}

/** Photographs are left out: most hold no text, and nobody can tell that from text that is too dark to be read. */
export async function unreadPages(evidenceFile: Prisma.EvidenceFileWhereInput): Promise<Map<string, number[]>> {
  const rows = await prisma.evidencePage.findMany({
    where: { evidenceFile: { AND: [evidenceFile, { detectedMimeType: { in: ['application/pdf', 'image/tiff'] } }] }, OR: NOTHING_KNOWN.map((reason) => ({ textCheck: { path: ['notCompared'], equals: reason! } })) },
    select: { evidenceFileId: true, page: true }, orderBy: { page: 'asc' },
  });
  const pages = new Map<string, number[]>();
  const add = (id: string, page: number) => pages.set(id, [...(pages.get(id) ?? []), page]);
  for (const { evidenceFileId, page } of rows) add(evidenceFileId, page);
  for (const { id, last, pageCount } of await longerThanRead(evidenceFile)) for (let page = last + 1; page <= pageCount; page++) add(id, page);
  return pages;
}

/** "page 3", "pages 1 to 3, 5" */
export function pagesText(pages: number[]): string {
  const runs: Array<[number, number]> = [];
  for (const page of pages) {
    const last = runs.at(-1);
    if (last && last[1] === page - 1) last[1] = page;
    else runs.push([page, page]);
  }
  return `${pages.length === 1 ? 'page' : 'pages'} ${runs.map(([from, to]) => (from === to ? `${from}` : `${from} to ${to}`)).join(', ')}`;
}
