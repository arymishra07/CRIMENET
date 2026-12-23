/** The pages of a stored PDF, read part by part. Each part is kept when it is done, so a job that is started again goes on after it. */
import type { Prisma } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { toReadPdf, type ReadPdf } from '../parsers/pdf/extract-pages.js';
import { nextPages, readPages, type ServicePage } from '../parsers/pdf/page-parts.js';
import { readReadable } from './copies/opened-pdf.js';

/** Raise it when pages are read in another way: what is kept from the old one is then read again. */
const READER = 'pages 1';

interface StoredPdf { id: string; sha256Hash: string }

/** Pages kept from exactly these bytes. */
const kept = (file: Pick<StoredPdf, 'id' | 'sha256Hash'>) => ({ evidenceFileId: file.id, sha256: file.sha256Hash.toLowerCase(), reader: READER });

export interface Progress { done: number; total: number; seconds: number }

/** For a new start: takes away what cannot be used, and the pages that could not be read, which are tried once more. */
export async function forgetUnusable(file: StoredPdf): Promise<void> {
  const { evidenceFileId, sha256, reader } = kept(file);
  await prisma.evidencePageReading.deleteMany({
    where: { evidenceFileId, OR: [{ sha256: { not: sha256 } }, { reader: { not: reader } }, { reading: { path: ['notCompared'], equals: 'not_read' } }] },
  });
}

async function pagesKept(file: StoredPdf): Promise<{ there: Set<number>; total: number | null }> {
  const rows = await prisma.evidencePageReading.findMany({ where: kept(file), select: { page: true, totalPages: true } });
  return { there: new Set(rows.map((row) => row.page)), total: rows[0]?.totalPages ?? null };
}

const keep = (file: StoredPdf, totalPages: number, pages: ServicePage[]) =>
  prisma.evidencePageReading.createMany({
    data: pages.map((reading) => ({ ...kept(file), page: reading.pageNumber, totalPages, reading: reading as unknown as Prisma.InputJsonObject })),
    skipDuplicates: true,
  });

/** Reads the next pages that are missing and keeps them. */
export async function readNextPart(file: StoredPdf): Promise<Progress> {
  const { there, total } = await pagesKept(file);
  const range = nextPages(there, total);
  if (!range) return { done: there.size, total: total!, seconds: 0 };

  const { bytes, sha256 } = await readReadable(file.id);
  const part = await readPages(bytes, range);
  if (part.sha256 !== (sha256 ?? file.sha256Hash).toLowerCase()) throw new Error('The answer of the document service is about other bytes than the stored file');
  if (total !== null && part.totalPages !== total) throw new Error('Document analysis sent a page count that is not the one of the first pages');
  if (part.pagesInFile && part.pagesInFile > part.totalPages) await prisma.evidenceFile.update({ where: { id: file.id }, data: { pageCount: part.pagesInFile } });
  await keep(file, part.totalPages, part.pages);
  return { done: there.size + part.pages.length, total: part.totalPages, seconds: part.seconds ?? 0 };
}

/** The time for this file is up: the pages that are left are kept as not read. */
export async function giveUpTheRest(file: StoredPdf): Promise<void> {
  const { there, total } = await pagesKept(file);
  const nothing = { text: '', tables: [], words: [] };
  const left = Array.from({ length: total ?? 0 }, (_, at) => at + 1).filter((page) => !there.has(page));
  await keep(file, total!, left.map((pageNumber) => ({
    pageNumber, ...nothing, pageClass: 'text', confidence: null, width: 0, height: 0, rotation: 0, fileReading: nothing, pictureReading: null, notCompared: 'not_read',
  })));
}

/** How many pages nobody could read. */
export const countUnread = (file: StoredPdf): Promise<number> =>
  prisma.evidencePageReading.count({ where: { ...kept(file), reading: { path: ['notCompared'], equals: 'not_read' } } });

/** The whole file, or null while a page of it is missing. */
export async function wholeReading(evidenceFileId: string): Promise<ReadPdf | null> {
  const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: { id: true, sha256Hash: true, pageCount: true } });
  if (!file) return null;
  const rows = await prisma.evidencePageReading.findMany({ where: kept(file), select: { totalPages: true, reading: true } });
  if (rows.length === 0 || rows.length !== rows[0]!.totalPages) return null;
  const { totalPages } = rows[0]!;
  return toReadPdf(rows.map((row) => row.reading as unknown as ServicePage), totalPages, Math.max(totalPages, file.pageCount ?? 0));
}

/** The pages have been put together and stored in their final place. */
export async function forgetReading(evidenceFileId: string): Promise<void> {
  await prisma.evidencePageReading.deleteMany({ where: { evidenceFileId } });
}
