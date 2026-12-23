/** What would go into a package of a case and what would stay out, worked out the same way for a preview and for the package. */
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { dropDecoys } from '../dlp/tripwire-scope.js';
import { originalOf } from '../evidence/copies/working-copy.js';
import { withStandings } from '../evidence/fir-check.js';
import { latestSignatureCheck } from '../evidence/pdf-signatures.js';
import { mayOpen } from '../evidence/scan-state.js';
import { whatFileIs, type WhatFile } from '../evidence/what-file-is.js';
import type { EvidenceFile, EvidenceVersion } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import type { Protection } from '../sensitive/protected-text.js';
import { downloadStream } from '../storage/object-store.js';
import { AppError } from '../types/app-error.js';
import { packagedNames } from './package-entries.js';
import { cleanName, copyName, outright, redactedCopy, type CopyResult } from './redacted-copy.js';
import { signatureFacts, type SignatureFacts } from './signature-words.js';

/** The copies of one package are held in memory until it is written. */
const MAX_COPIES = 200 * 1024 * 1024;

export interface PlannedFile {
  file: EvidenceFile & { version: Pick<EvidenceVersion, 'documentId' | 'version'> | null };
  what: WhatFile;
  /** The name of the original, redacted. */
  name: string;
  /** Where the copy stands in the package. Null when the file stays out. */
  path: string | null;
  result: CopyResult;
  signatures: SignatureFacts | null;
}

async function read(stream: Readable, keep: boolean): Promise<{ sha256: string; bytes: Buffer }> {
  const hash = createHash('sha256');
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    hash.update(chunk as Buffer);
    if (keep) chunks.push(Buffer.from(chunk as Buffer));
  }
  return { sha256: hash.digest('hex'), bytes: Buffer.concat(chunks) };
}

export async function readPages(file: Pick<EvidenceFile, 'id' | 'detectedMimeType' | 'pageCount' | 'processingStatus'>) {
  if (file.detectedMimeType !== 'application/pdf') return { pageCount: null, pages: [] };
  const complete = ['COMPLETED', 'NEEDS_REVIEW'].includes(file.processingStatus);
  const pages = await prisma.evidencePage.findMany({
    where: { evidenceFileId: file.id }, orderBy: { page: 'asc' }, select: { page: true, words: true, textCheck: true },
  });
  return { pageCount: complete ? file.pageCount : null, pages };
}

async function plan(file: PlannedFile['file'], protection: Protection, number: number, clean: (text: string) => string) {
  const source = { type: file.detectedMimeType, sizeBytes: Number(file.sizeBytes) };
  const stored = await originalOf(file).then(({ storageKey }) => downloadStream(storageKey)).then((stream) => read(stream, outright(source) === null)).catch(() => null);
  if (stored === null) throw AppError.conflict(409, `Export stopped: ${file.originalFileName} could not be read from storage.`);
  // A signed list naming a file whose bytes have changed since it was received proves nothing.
  if (stored.sha256 !== file.sha256Hash.toLowerCase()) {
    throw AppError.conflict(409, `Export stopped: ${file.originalFileName} no longer matches the hash recorded when it was uploaded.`);
  }
  const result = await redactedCopy({ ...source, ...(await readPages(file)) }, stored.bytes, protection);
  return {
    file, result, what: whatFileIs(file), name: cleanName(file.originalFileName, protection, number),
    path: 'copy' in result ? copyName(file.originalFileName, result.copy.extension, protection, number) : null,
    signatures: signatureFacts(await latestSignatureCheck(file), clean),
  };
}

/** The files of the case, or those that were picked. Decoys are never part of an export. */
export async function filesToExport(caseId: string, picked: string[] | null) {
  const found = await prisma.evidenceFile.findMany({
    where: { caseId, ...(picked && { id: { in: picked } }) }, orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
    include: { version: { select: { documentId: true, version: true } } },
  });
  return withStandings(await dropDecoys('EVIDENCE_FILE', found, (file) => file.id));
}

export async function planFiles(caseId: string, picked: string[] | null, protection: Protection, clean: (text: string) => string): Promise<PlannedFile[]> {
  const files = await filesToExport(caseId, picked);
  // Never left out silently: the officer sees which files hold the package up and can pick the others.
  const locked = files.filter((file) => !mayOpen(file));
  if (locked.length > 0) {
    const names = (some: typeof locked) => some.map((f) => f.originalFileName).join(', ');
    const outside = locked.filter((file) => file.changedOutsideAt);
    const unscanned = locked.filter((file) => !file.changedOutsideAt);
    const why = [outside.length > 0 && `${names(outside)} was changed outside the application`, unscanned.length > 0 && `${names(unscanned)} did not pass a virus scan`];
    throw AppError.conflict(409, `Export stopped: ${why.filter(Boolean).join('. ')}. Pick the other files.`);
  }

  const planned: PlannedFile[] = [];
  let size = 0;
  for (const [index, file] of files.entries()) {
    const one = await plan(file, protection, index + 1, clean);
    size += 'copy' in one.result ? one.result.copy.text.length : 0;
    if (size > MAX_COPIES) throw AppError.unprocessable(422, 'Export stopped: these files hold too much text for one package. Pick fewer files.');
    planned.push(one);
  }
  const names = packagedNames(planned.flatMap(({ path }) => (path ? [path] : [])));
  return planned.map((one) => ({ ...one, path: one.path && `${one.what.kind === 'EVIDENCE' ? 'evidence' : 'fir'}/${names.shift()!}` }));
}
