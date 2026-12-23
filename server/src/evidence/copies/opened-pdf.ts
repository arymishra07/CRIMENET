/**
 * A PDF that is locked with a password. The officer types the password once; it is used for one request to the document
 * service and is neither stored nor logged. What is kept is a copy without the lock, with a fingerprint of its own. The
 * file as it was received stays as it is, and its signatures are checked on that one.
 */
import { createHash } from 'node:crypto';
import { env } from '../../env.js';
import prisma from '../../lib/db.js';
import { refusalOf } from '../../parsers/document-service.js';
import { downloadAsBuffer } from '../../storage/object-store.js';
import { AppError } from '../../types/app-error.js';
import { createAndAnchorArtifact } from '../../utils/artifact.js';
import { safeFetch } from '../../utils/fetch.js';
import { assertMayOpen, queueReading, SCAN_FIELDS } from '../scan-state.js';
import { isOtherBytes } from './checked-stream.js';
import { isGone } from './places.js';
import { readWorkingCopy, withWorkingCopy, type Copy } from './working-copy.js';

const KIND = 'OPENED_PDF';
const PDF = 'application/pdf';
const BEING_READ = ['SCANNING', 'QUEUED', 'PROCESSING'];

async function withoutLock(bytes: Buffer, password: string): Promise<Buffer> {
  if (!env.DOCUMENT_ANALYSIS_SERVICE_URL) throw AppError.notConfigured('Opening a locked PDF', ['DOCUMENT_ANALYSIS_SERVICE_URL']);
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: PDF }), 'locked.pdf');
  form.append('password', password);
  const away = () => AppError.serviceUnavailable(503, 'The document service did not answer, so the file could not be opened. Try again later.');
  const response = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/unlock-pdf`, {
    method: 'POST', headers: { 'x-internal-service-key': env.INTERNAL_SERVICE_KEY }, body: form,
  }).catch(() => { throw away(); });
  if (!response.ok) {
    const refusal = await refusalOf(response, 'Opening the PDF');
    throw refusal instanceof AppError ? refusal : away();
  }
  return Buffer.from(await response.arrayBuffer());
}

/** Opens the file with the password and has it read again. */
export async function openWithPassword(id: string, password: string): Promise<void> {
  const file = await prisma.evidenceFile.findUnique({
    where: { id }, select: { id: true, caseId: true, detectedMimeType: true, originalFileName: true, origin: true, ...SCAN_FIELDS },
  });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  assertMayOpen(file);
  if (file.detectedMimeType !== PDF) throw AppError.badRequest(400, 'Only a PDF can be opened with a password here.');
  if (BEING_READ.includes(file.processingStatus)) throw AppError.conflict(409, 'This file is being read just now. Try again when that has ended.');

  const opened = await withoutLock(await readWorkingCopy(id), password);
  await createAndAnchorArtifact(id, KIND, opened, 'qpdf', '1.0', { madeFrom: 'the received file, with the password an officer gave' });
  await prisma.$transaction(async (tx) => {
    await queueReading(tx, file);
    await tx.evidenceFile.update({ where: { id }, data: { processingStatus: 'QUEUED' } });
  });
}

const gone = () => AppError.unprocessable(422, 'The opened copy of this PDF is gone or was changed, so it is not used. Enter the password again.');

/** The copy without the lock, or null where none was made. */
async function openedCopy(id: string): Promise<Copy | null> {
  const file = await prisma.evidenceFile.findUnique({
    where: { id }, select: { ...SCAN_FIELDS, artifacts: { where: { kind: KIND }, orderBy: { createdAt: 'desc' }, take: 1, select: { storageKey: true, sha256: true } } },
  });
  const opened = file?.artifacts?.[0];
  if (!file || !opened) return null;
  assertMayOpen(file);
  return opened;
}

async function fromStore<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw isOtherBytes(error) || isGone(error) ? gone() : error;
  }
}

/** For everything that reads the pages: the copy without the lock where there is one, and the working copy otherwise. */
export async function withReadable<T>(id: string, use: (copy: Copy) => Promise<T>): Promise<T> {
  const opened = await openedCopy(id);
  return opened ? fromStore(() => use(opened)) : withWorkingCopy(id, use);
}

/** `sha256` is given for an opened copy only: any other is compared with the fingerprint of the file. */
export async function readReadable(id: string): Promise<{ bytes: Buffer; sha256: string | null }> {
  const opened = await openedCopy(id);
  if (!opened) return { bytes: await readWorkingCopy(id), sha256: null };
  const bytes = await fromStore(() => downloadAsBuffer(opened.storageKey));
  if (createHash('sha256').update(bytes).digest('hex') !== opened.sha256) throw gone();
  return { bytes, sha256: opened.sha256 };
}
