/** Reads the times a stored file carries inside it, and keeps the reading with the file. */
import { z } from 'zod';
import { env } from '../../env.js';
import prisma from '../../lib/db.js';
import { AppError } from '../../types/app-error.js';
import { safeFetch } from '../../utils/fetch.js';
import { logger } from '../../utils/logger.js';
import { serviceHeaders } from '../../utils/service-headers.js';
import { readWorkingCopy } from '../copies/working-copy.js';
import { failed, fileTime, outcomeOf, READ_HERE, type Outcome } from './stored-times.js';

/** Raise it when the meaning of a stored reading changes. */
export const READER_VERSION = 'file-times 1';
/** A little longer than the document service gives itself. */
const TIMEOUT_MS = 45_000;

const answer = z.object({ sha256: z.string(), times: z.array(fileTime).max(10) });

interface StoredFile { id: string; sha256Hash: string; detectedMimeType: string | null }
async function askFor(file: StoredFile): Promise<Outcome> {
  if (!env.DOCUMENT_ANALYSIS_SERVICE_URL) return failed('The document service is not set up');
  const bytes = await readWorkingCopy(file.id).catch(() => null);
  if (!bytes) return failed('The stored file could not be opened', true);

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: file.detectedMimeType! }), 'original');
  let response: Response;
  let body: unknown;
  try {
    response = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/file-times`, {
      method: 'POST', headers: serviceHeaders(), body: form, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await response.json();
  } catch {
    return failed('The document service gave no usable answer', true);
  }
  if (!response.ok) {
    const detail = (body as { detail?: unknown } | null)?.detail;
    return failed(typeof detail === 'string' ? detail.slice(0, 300) : 'The document service could not read them', response.status >= 500);
  }
  const read = answer.safeParse(body);
  if (!read.success) return failed('The document service answered in a form this server does not know');
  if (read.data.sha256 !== file.sha256Hash.toLowerCase()) return failed('The stored file no longer matches its fingerprint');
  return outcomeOf(read.data.times);
}

/** One stage of reading a file. A failure is kept as an error with the file and does not stop the other stages. */
export async function readFileTimesStep({ step, evidenceFileId, mimeType }: { step: any; evidenceFileId: string; mimeType: string }): Promise<void> {
  if (!READ_HERE.includes(mimeType)) return;
  try {
    await step.run('FILE_TIMES', async () => {
      const file = await prisma.evidenceFile.findUnique({
        where: { id: evidenceFileId }, select: { id: true, caseId: true, sha256Hash: true, detectedMimeType: true },
      });
      if (!file) return;
      const known = { evidenceFileId, readerVersion: READER_VERSION, outcome: { in: ['FOUND' as const, 'NONE' as const] } };
      if (await prisma.fileTimeReading.findFirst({ where: known, select: { id: true } })) return;
      const { tryAgain, times, ...result } = await askFor(file);
      await prisma.fileTimeReading.create({
        data: { ...result, times: times as object[], evidenceFileId, caseId: file.caseId, readerVersion: READER_VERSION },
      });
      if (tryAgain) throw AppError.serviceUnavailable(503, result.error ?? 'The times in the file were not read');
    });
  } catch (error) {
    logger.warn({ evidenceFileId, error: error instanceof Error ? error.message : 'unknown' }, 'The times in a file could not be read');
  }
}
