/** Checks the signatures in a stored PDF, on exactly the bytes that were received, and keeps the outcome with the file's other steps. */
import { env } from '../env.js';
import prisma from '../lib/db.js';
import { safeFetch } from '../utils/fetch.js';
import { logger } from '../utils/logger.js';
import { isAboutTheFile, readWorkingCopy } from './copies/working-copy.js';
import { signatureReport, type SignatureCheck, type SignatureReport } from './signature-report.js';

const STAGE = 'PDF_SIGNATURES';
const PDF = 'application/pdf';
/** A little longer than the document service gives itself. */
const TIMEOUT_MS = 120_000;

class CheckFailed extends Error {
  constructor(message: string, readonly tryAgain = false) {
    super(message);
  }
}

async function askService(bytes: Buffer): Promise<SignatureReport> {
  if (!env.DOCUMENT_ANALYSIS_SERVICE_URL) throw new CheckFailed('The document service is not set up. Set DOCUMENT_ANALYSIS_SERVICE_URL.');
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: PDF }), 'original.pdf');
  let response: Response;
  let body: unknown;
  try {
    response = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/pdf-signatures`, {
      method: 'POST',
      headers: { 'x-internal-service-key': env.INTERNAL_SERVICE_KEY },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await response.json();
  } catch {
    throw new CheckFailed('The document service gave no usable answer', true);
  }
  if (!response.ok) {
    const detail = (body as { detail?: unknown } | null)?.detail;
    throw new CheckFailed(typeof detail === 'string' ? detail.slice(0, 300) : 'The signature check failed', response.status >= 500);
  }
  const report = signatureReport.safeParse(body);
  if (!report.success) throw new CheckFailed('The document service answered in a form this server does not know');
  return report.data;
}

async function check(file: { id: string; sha256Hash: string }): Promise<SignatureReport> {
  const bytes = await readWorkingCopy(file.id).catch((error: unknown) => {
    if (isAboutTheFile(error)) throw new CheckFailed(`Its signatures were not checked. ${error.message}`);
    throw new CheckFailed('The stored file could not be read', true);
  });
  const report = await askService(bytes);
  if (report.sha256 !== file.sha256Hash.toLowerCase()) throw new CheckFailed('The answer is about other bytes than the stored file');
  return report;
}

/**
 * One stage of reading a PDF. A failed check is recorded as an error, never as "unsigned", and the text
 * is still read. When the service itself failed, the job runner tries this stage again first.
 */
export async function checkSignaturesStep({ step, evidenceFileId }: { step: any; evidenceFileId: string }): Promise<void> {
  try {
    await step.run(STAGE, async () => {
      const file = await prisma.evidenceFile.findUnique({
        where: { id: evidenceFileId },
        select: { id: true, sha256Hash: true, detectedMimeType: true },
      });
      if (file?.detectedMimeType !== PDF) return;
      const log = await prisma.evidenceStageLog.create({
        data: { evidenceFileId, stage: STAGE, status: 'RUNNING', startedAt: new Date() },
      });
      const finish = (data: { status: string; error?: string; metrics?: SignatureReport }) =>
        prisma.evidenceStageLog.update({ where: { id: log.id }, data: { ...data, finishedAt: new Date() } });
      try {
        const report = await check(file);
        const failed = report.signatures.filter((signature) => signature.problem).length;
        await finish({
          metrics: report,
          status: failed ? 'ERROR' : 'COMPLETED',
          ...(failed ? { error: `${failed} of ${report.signatures.length} signatures could not be checked` } : {}),
        });
      } catch (error) {
        const known = error instanceof CheckFailed ? error : new CheckFailed('The signature check failed', true);
        await finish({ status: 'ERROR', error: known.message });
        if (known.tryAgain) throw known;
      }
    });
  } catch (error) {
    logger.warn({ evidenceFileId, error: error instanceof Error ? error.message : 'unknown' }, 'PDF signatures could not be checked');
  }
}

/** Checked at this moment. Null when it could not be done, which is not the same as "no signature". Another kind of file has none. */
export async function signaturesNow(file: { id: string; sha256Hash: string; detectedMimeType: string | null }): Promise<SignatureReport | null> {
  if (file.detectedMimeType !== PDF) {
    return { tool: 'none', toolVersion: '0', sha256: file.sha256Hash, trustData: { certificates: 0, revocationLists: 0, sha256: null }, looseSignatureData: false, signatures: [] };
  }
  try {
    return await check(file);
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    logger.warn({ reason: error.message }, 'The signatures of a reference could not be checked');
    return null;
  }
}

/** The newest check of a PDF, or null for other kinds of file. */
export async function latestSignatureCheck(file: { id: string; detectedMimeType: string | null }): Promise<SignatureCheck | null> {
  if (file.detectedMimeType !== PDF) return null;
  const row = await prisma.evidenceStageLog.findFirst({
    where: { evidenceFileId: file.id, stage: STAGE },
    orderBy: { startedAt: 'desc' },
  });
  if (!row) return { state: 'NOT_CHECKED', checkedAt: null, error: null, report: null };
  const report = signatureReport.safeParse(row.metrics).data ?? null;
  const checkedAt = (row.finishedAt ?? row.startedAt).toISOString();
  if (row.status === 'RUNNING') return { state: 'RUNNING', checkedAt, error: null, report: null };
  if (row.status === 'COMPLETED' && report) return { state: 'CHECKED', checkedAt, error: null, report };
  return { state: 'ERROR', checkedAt, error: row.error ?? 'The stored outcome could not be read', report };
}
