/**
 * Where in the original file something stands. Only what the reader of the file really knows is
 * given: an unknown page or rectangle stays unknown, and no page is assumed.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { holdsPages, PICTURES } from './picture-kinds.js';


/** Points from the top left corner of the page as it is shown, that is after its rotation. */
export interface WordPlace { text: string; x0: number; top: number; x1: number; bottom: number }

type Rect = [x0: number, top: number, x1: number, bottom: number];

export interface SourceLocator {
  /** The original file as it was received. */
  evidenceFileId: string;
  sha256: string;
  kind: 'page';
  /** Physical page of the file, blank pages counted. */
  page: number;
  /** Null when the reader does not know where on the page it stands. */
  rect: Rect | null;
  pageWidth?: number;
  pageHeight?: number;
  rotation?: number;
  units?: 'pt';
  origin?: 'top-left';
}

interface PlacedFile { id: string; sha256Hash: string; detectedMimeType: string | null }

/** The pages of a PDF or a scan are counted when it is read; any other picture is one. Null: not known. */
export function knownPageCount(file: { detectedMimeType: string | null; pageCount?: number | null }): number | null {
  if (file.detectedMimeType === 'application/pdf' || holdsPages(file.detectedMimeType)) return file.pageCount ?? null;
  return PICTURES.includes(file.detectedMimeType ?? '') ? 1 : null;
}

/** Text, tables and office files are not cut into the pages a viewer shows, so "page 1" means nothing for them. */
export function hasSourcePages(mimeType: string | null | undefined): boolean {
  return !mimeType || mimeType === 'application/pdf' || mimeType.startsWith('image/');
}

/** The page asked for, refused when the file cannot have it. */
export function requestedPage(asked: unknown, count: number | null): number {
  if (typeof asked !== 'string' || !/^[1-9]\d{0,5}$/.test(asked)) {
    throw AppError.badRequest(400, 'The page must be a whole number, 1 or more.');
  }
  const page = Number(asked);
  if (count !== null && page > count) {
    throw AppError.notFound(404, `This file has ${count === 1 ? '1 page' : `${count} pages`}. There is no page ${page}.`);
  }
  return page;
}

const bare = (word: string) => word.toLowerCase().replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '');

/** The rectangle around `value`, when its words stand together in exactly one place on the page. */
export function findRect(words: WordPlace[], value: string): Rect | null {
  const wanted = value.split(/\s+/).map(bare).filter(Boolean);
  if (wanted.length === 0) return null;
  const starts = words.flatMap((_, i) => (wanted.every((part, j) => words[i + j] && bare(words[i + j]!.text) === part) ? [i] : []));
  if (starts.length !== 1) return null;
  const found = words.slice(starts[0], starts[0]! + wanted.length);
  return [
    Math.min(...found.map((w) => w.x0)), Math.min(...found.map((w) => w.top)),
    Math.max(...found.map((w) => w.x1)), Math.max(...found.map((w) => w.bottom)),
  ];
}

/** Gives each value read from a file its place in that file. */
export async function withPlaces<T extends { chunkId: string | null; text: string }>(file: PlacedFile, values: T[]) {
  const chunkIds = values.flatMap((v) => (v.chunkId ? [v.chunkId] : []));
  const chunks = hasSourcePages(file.detectedMimeType) && chunkIds.length > 0
    ? await prisma.caseNarrativeEmbedding.findMany({
        where: { evidenceFileId: file.id, id: { in: chunkIds } },
        select: { id: true, page: true },
      })
    : [];
  const pageOf = new Map(chunks.map((c) => [c.id, c.page]));
  const pages = [...new Set(chunks.flatMap((c) => (c.page ? [c.page] : [])))];
  const layouts = pages.length > 0
    ? await prisma.evidencePage.findMany({ where: { evidenceFileId: file.id, page: { in: pages } } })
    : [];
  const layoutOf = new Map(layouts.map((l) => [l.page, l]));

  return values.map(({ chunkId, ...value }) => {
    const page = chunkId ? pageOf.get(chunkId) : null;
    if (!page) return { ...value, locator: null };
    const layout = layoutOf.get(page);
    const rect = layout ? findRect((layout.words ?? []) as unknown as WordPlace[], value.text) : null;
    const locator: SourceLocator = {
      evidenceFileId: file.id, sha256: file.sha256Hash, kind: 'page', page, rect,
      ...(rect && layout && {
        pageWidth: layout.width, pageHeight: layout.height, rotation: layout.rotation, units: 'pt', origin: 'top-left',
      }),
    };
    return { ...value, locator };
  });
}
