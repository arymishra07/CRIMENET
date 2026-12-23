import type { Request, Response } from 'express';
import { extname } from 'path';
import busboy from 'busboy';
import { getCaseById } from '../repositories/evidence-file.repository.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { ingest } from '../evidence/evidence-intake.service.js';
import type { EvidenceSourceType } from '../generated/prisma/enums.js';
import { evidenceSourceTypeSchema } from '../validations/evidence.validation.js';
import { buildWorkingCopy } from '../dlp/working-copy.service.js';
import prisma from '../lib/db.js';
import { resolveEvidenceAccess } from '../access/access-grant.service.js';
import type { Role } from '../auth/policy/index.js';
import { sessionUser as signedIn } from '../auth/session-user.js';
import { BROKEN_OFF, isBrokenOff, readForm } from '../uploads/read-form.js';
import { addsOnly, getsReceipts, ONLY_THE_FILE, receiptOf } from '../uploads/upload-receipts.js';
import type { UploadReceiptView } from '../uploads/upload.schemas.js';
import { issueViewerToken, consumeViewerToken } from '../dlp/viewer-token.service.js';
import { buildWatermarkText, renderTile } from '../dlp/watermark.service.js';
import { howKept } from '../evidence/copies/how-kept.js';
import type { WorkingCheck } from '../evidence/copies/how-kept.schemas.js';
import { withReadable } from '../evidence/copies/opened-pdf.js';
import { compareWorkingCopy } from '../evidence/copies/working-copy.js';
import { recordDownload } from '../dlp/download-budget.service.js';
import { fileToDownload } from '../dlp/guarded-download.js';
import { checkTripwire } from '../dlp/tripwire.service.js';
import { checkNetworkFence } from '../dlp/network-fence.service.js';
import { createHash } from 'crypto';
import { audit } from '../audit/audit.service.js';
import { checkIntegrity } from '../evidence/evidence-integrity.service.js';
import { checkStoredFile } from '../direct-access/stored-check.js';
import { logger } from '../utils/logger.js';
import { assertStillMayView } from '../evidence/evidence-access.js';
import { caseFilesQuery, listCaseFiles } from '../evidence/case-files.js';
import { firAnswerField } from '../evidence/fir-answer-at-upload.js';
import { withStandings } from '../evidence/fir-check.js';
import { whatFileIs } from '../evidence/what-file-is.js';
import { assertMayOpen, assertMayReadClosed, mayOpen, queueReading, scanStateOf } from '../evidence/scan-state.js';
import { isRecording } from '../evidence/media/media-types.js';
import { latestSignatureCheck } from '../evidence/pdf-signatures.js';
import { readingNotes } from '../evidence/reading-notes.js';
import { whyRowsWait } from '../importers/import-by-itself.js';
import { noTableNote } from '../importers/pdf/kept-table.js';
import { rescan } from '../evidence/rescan.service.js';
import { ledgerStateOf } from '../ledger/evidence-anchoring.service.js';
import { noteAuditCase } from '../middleware/audit.middleware.js';
import { knownPageCount, requestedPage, withPlaces } from '../evidence/source-place.js';
import { readTextCheck } from '../evidence/text-check.js';
import { collectionField } from '../evidence/times/times.schemas.js';

const MOST_FILES = 20;

/** What the officer reads. A message of the store or the database names inner machines and helps nobody. */
function wordsOf(error: unknown): string {
  if (isBrokenOff(error)) return BROKEN_OFF;
  if (error instanceof AppError) return error.message;
  logger.error({ err: error }, 'A handed-in file could not be stored');
  return 'The file could not be stored. Try again in a moment.';
}

export async function uploadEvidenceCases(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  if (!caseId) {
    throw AppError.badRequest(400, 'caseId is required');
  }

  const evidenceCase = await getCaseById(caseId);
  if (!evidenceCase) {
    throw AppError.notFound(404, `Case "${caseId}" not found.`);
  }

  // `sourceType` (CDR, BANK_STATEMENT, ...) comes in the query or as a field ahead of the files.
  const fromQuery = evidenceSourceTypeSchema.optional().parse(req.query.sourceType);
  let declaredType: string | undefined;
  let newVersionOf: string | undefined;
  let collection: string | undefined;
  let firAnswer: string | undefined;
  // Who may only add a file says one thing about it, whether it is an FIR. An officer of the case records the rest.
  const { role } = signedIn(req);
  const fileOnly = addsOnly(role);
  // An uploader is given receipts and no word about the file as the case has it.
  const receipts: UploadReceiptView[] | undefined = getsReceipts(role) ? [] : undefined;
  let saidMore = fileOnly && fromQuery !== undefined;

  const bb = busboy({ headers: req.headers, limits: { files: MOST_FILES }, defParamCharset: 'utf8' });
  const results: any[] = [];
  const errors: any[] = [];

  const promises: Promise<void>[] = [];

  bb.on('filesLimit', () => errors.push({ fileName: '', error: `Only the first ${MOST_FILES} files were taken. Send the others in another upload.` }));
  bb.on('field', (name, value) => {
    if (name === 'sourceType') declaredType = value;
    if (name === 'newVersionOf') newVersionOf = value;
    if (name === 'collection') collection = value;
    if (name === 'firAnswer') firAnswer = value;
    else if (fileOnly && value) saidMore = true;
  });

  bb.on('file', (name, fileStream, info) => {
    const { filename, encoding, mimeType } = info;
    
    const sourceType = evidenceSourceTypeSchema.optional().safeParse(declaredType ?? fromQuery);
    if (!sourceType.success) {
      errors.push({ fileName: filename ?? '', error: 'Unknown sourceType' });
      fileStream.resume();
      return;
    }
    if (saidMore) {
      errors.push({ fileName: filename ?? '', error: ONLY_THE_FILE });
      fileStream.resume();
      return;
    }
    if (!filename) {
      errors.push({ fileName: '', error: 'The file has no name' });
      fileStream.resume();
      return;
    }

    // Names the file right after it, not every file of the upload.
    const earlier = newVersionOf || undefined;
    newVersionOf = undefined;
    const stated = collectionField(collection);
    collection = undefined;
    if (stated && !stated.success) {
      errors.push({ fileName: filename, error: stated.error.issues[0]?.message ?? 'The statement about the collection is not valid' });
      fileStream.resume();
      return;
    }

    const said = firAnswerField(firAnswer, sourceType.data);
    firAnswer = undefined;
    if (!said.success) {
      errors.push({ fileName: filename, error: said.error.issues[0]!.message });
      fileStream.resume();
      return;
    }

    // We sniff the stream via ingest
    const promise = ingest({
      user: req.session?.user,
      caseId,
      stream: fileStream,
      fileName: filename,
      declaredMime: mimeType,
      origin: 'UPLOAD',
      sourceType: sourceType.data as EvidenceSourceType | undefined,
      newVersionOf: earlier,
      collection: stated?.data,
      firAnswer: said.data,
      fileOnly,
      receipt: Boolean(receipts),
    }).then(async (evidence) => {
      if (receipts) return void receipts.push(await receiptOf(evidence.receiptId!));
      results.push({
        fileName: filename,
        evidenceFileId: evidence.id,
        status: evidence.processingStatus,
        scanState: scanStateOf(evidence),
        locked: !mayOpen(evidence),
        sourceType: evidence.sourceType,
        duplicate: evidence.duplicate,
        suggestedSourceType: evidence.suggestedSourceType,
        firNote: 'firNote' in evidence ? evidence.firNote : null,
      });
    }).catch((err: unknown) => {
      errors.push({ fileName: filename, error: wordsOf(err) });
      // Drain stream to avoid blocking
      fileStream.resume();
    });

    promises.push(promise);
  });

  await readForm(req, bb).catch((error: Error) => errors.push({ fileName: '', error: error.message }));
  await Promise.allSettled(promises);

  if (errors.length > 0 && results.length === 0 && !receipts?.length) {
    throw AppError.badRequest(400, `Upload failed: ${[...new Set(errors.map((e) => e.error))].join(', ')}`);
  }

  AppResponse.accepted(res, 'Files received and queued for processing.', {
    results,
    receipts,
    errors: errors.length > 0 ? errors : undefined
  });
}

export async function getEvidenceCases(req: Request, res: Response): Promise<void> {
  const { limit } = caseFilesQuery.parse(req.query);
  AppResponse.ok(res, 'Evidence retrieved', await listCaseFiles(req.params.caseId as string, limit));
}

export async function getEvidenceDetails(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const sessionUser = req.session?.user as Record<string, unknown>;
  const user = {
    id: sessionUser.id as string,
    role: sessionUser.role as Role,
    policeStationId: sessionUser.policeStationId as string | undefined,
  };

  const access = await resolveEvidenceAccess(user, id, 'VIEW', { spendView: false });

  // Under a grant the file is read only through its watermarked pages: its name and kind are
  // enough to open them, and nothing read out of it goes along.
  if (access.via === 'access-grant') {
    const named = await prisma.evidenceFile.findUnique({
      where: { id },
      select: { id: true, caseId: true, originalFileName: true, detectedMimeType: true },
    });
    if (!named) throw AppError.notFound(404, 'Evidence not found');
    const { caseId, ...shown } = named;
    noteAuditCase(req, caseId);
    AppResponse.ok(res, 'Evidence retrieved', { evidence: shown, entities: [] });
    return;
  }

  const evidence = await prisma.evidenceFile.findUnique({
    where: { id },
    include: { artifacts: { omit: { storageKey: true } } },
    omit: { storageKey: true }
  });

  if (!evidence) {
    throw AppError.notFound(404, 'Evidence not found');
  }
  noteAuditCase(req, evidence.caseId);

  // What was read out of the file, for the officer to check against the page.
  const entities = await prisma.extractedEntity.findMany({
    where: { evidenceFileId: id },
    select: { id: true, label: true, text: true, confidence: true, chunkId: true },
    orderBy: [{ label: 'asc' }, { start: 'asc' }],
    take: 200
  });

  // The ledger's own id of the fingerprint entry, which its proof is asked for by.
  const anchor = evidence.ledgerTxId
    ? await prisma.ledgerAnchor.findUnique({ where: { id: evidence.ledgerTxId }, select: { ledgerEntryId: true } })
    : null;

  const [notes, noTable, rowsWait] = [await readingNotes(id), await noTableNote(evidence), await whyRowsWait(evidence)];
  AppResponse.ok(res, 'Evidence retrieved', {
    evidence: { ...evidence, what: whatFileIs((await withStandings([evidence]))[0]!), scanState: scanStateOf(evidence), locked: !mayOpen(evidence), ledgerEntryId: anchor?.ledgerEntryId ?? null, ledgerState: ledgerStateOf(evidence) },
    entities: await withPlaces(evidence, entities),
    signatureCheck: await latestSignatureCheck(evidence),
    textCheck: await readTextCheck(id),
    readingNotes: [...notes.readingNotes, ...[noTable, rowsWait].filter((note) => note !== null)],
    needsPassword: notes.needsPassword,
    howKept: await howKept(evidence),
  });
}

/**
 * GET /api/evidence/:id/viewer-session
 * Issues a single-use viewer token. No bytes or URLs leave this response.
 * The token is used by the client to request individual page tiles.
 */
export async function getViewerSession(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const sessionUser = req.session?.user as Record<string, unknown>;
  const userId = sessionUser.id as string;
  const role = sessionUser.role as Role;

  await resolveEvidenceAccess({ id: userId, role, policeStationId: sessionUser.policeStationId as string | undefined }, id, 'VIEW');

  const evidence = await prisma.evidenceFile.findUnique({
    where: { id },
    include: { case: { select: { classification: true, policeStation: { select: { name: true } } } } },
  });
  if (!evidence) throw AppError.notFound(404, 'Evidence not found');
  noteAuditCase(req, evidence.caseId);

  assertMayReadClosed(evidence);

  // Check tripwire (silent — does not block)
  await checkTripwire({ resourceType: 'EVIDENCE_FILE', resourceId: id, userId, userRole: role, action: 'VIEW' });

  const classification = evidence.case.classification;
  const ip = (req.ip ?? '0.0.0.0').replace('::ffff:', '');
  const sessionId = (req.session as any)?.session?.id ?? 'unknown';

  await checkNetworkFence({ userId, classification, ip });

  const watermarkText = buildWatermarkText({
    userName: sessionUser.name as string ?? 'Unknown',
    userEmail: sessionUser.email as string ?? 'unknown@unknown',
    stationName: evidence.case.policeStation?.name ?? 'Unknown Station',
    sessionShort: sessionId.slice(0, 8),
    ipHash: createHash('sha256').update(ip).digest('hex').slice(0, 8),
  });

  const mimeType = evidence.detectedMimeType ?? evidence.declaredMimeType;
  const totalPages = knownPageCount(evidence); // null: not known, and no total is made up

  const session = await issueViewerToken({
    userId, evidenceFileId: id, sessionId, ip,
    userAgent: req.headers['user-agent'] ?? '',
    totalPages,
    watermarkLabel: watermarkText.split(' | ')[0] ?? '',
  });

  AppResponse.ok(res, 'Viewer session issued', {
    ...session,
    // No storageKey, no object-store URL
    classification,
    mimeType,
    fileName: evidence.originalFileName,
    isRestricted: classification === 'RESTRICTED',
  });
}

/**
 * GET /api/evidence/:id/tile/:page?token=<tokenId>
 * Validates token, fetches from R2 server-side, applies visible watermark,
 * returns PNG. No original bytes or URLs reach the browser.
 */
export async function getTile(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const rawToken = req.query.token;
  const tokenId: string | undefined = Array.isArray(rawToken)
    ? (rawToken[0] as string)
    : typeof rawToken === 'string' ? rawToken : undefined;
  const sessionUser = req.session?.user as Record<string, unknown>;
  const userId = sessionUser.id as string;

  if (!tokenId) throw AppError.badRequest(400, 'Viewer token required (query param: token).');

  const ip = (req.ip ?? '0.0.0.0').replace('::ffff:', '');
  const ua = req.headers['user-agent'] ?? '';

  const { evidenceFileId } = await consumeViewerToken({ tokenId, userId, ip, userAgent: ua });
  if (evidenceFileId !== id) throw AppError.forbidden(403, 'Token evidence mismatch.');

  const evidence = await prisma.evidenceFile.findUnique({
    where: { id },
    include: { case: { select: { classification: true, policeStation: { select: { name: true } } } } },
  });
  if (!evidence) throw AppError.notFound(404, 'Evidence not found');
  noteAuditCase(req, evidence.caseId);

  await assertStillMayView(
    { id: userId, role: sessionUser.role as Role, policeStationId: sessionUser.policeStationId as string | undefined },
    evidence,
  );
  assertMayOpen(evidence);
  if (isRecording(evidence.detectedMimeType)) throw AppError.badRequest(400, 'A recording has no pages. Open it by time.');
  const totalPages = knownPageCount(evidence);
  const page = requestedPage(req.params.page, totalPages);

  const sessionId = (req.session as any)?.session?.id ?? 'unknown';
  const watermarkText = buildWatermarkText({
    userName: sessionUser.name as string ?? 'Unknown',
    userEmail: sessionUser.email as string ?? 'unknown@unknown',
    stationName: evidence.case.policeStation?.name ?? 'Unknown Station',
    sessionShort: sessionId.slice(0, 8),
    ipHash: createHash('sha256').update(ip).digest('hex').slice(0, 8),
  });

  const tileBuffer = await withReadable(id, (copy) => renderTile({ ...copy, page, watermarkText, classification: evidence.case.classification }));

  // Issue a NEW token for the next page (the old one is consumed)
  const nextToken = await issueViewerToken({
    userId, evidenceFileId: id, sessionId, ip, userAgent: ua,
    totalPages, watermarkLabel: watermarkText.split(' | ')[0] ?? '',
  });

  res.set({
    'Content-Type': 'image/png',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Next-Viewer-Token': nextToken.tokenId,
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(tileBuffer);
}

/**
 * GET /api/evidence/:id/download-working-copy
 * Downloads a watermarked working copy. Never alters the stored original.
 * Budget-gated, ledger-anchored, receipt-written.
 */
export async function downloadWorkingCopy(req: Request, res: Response): Promise<void> {
  const { evidence, user, stepUpRequired, receipt } = await fileToDownload(req);
  const sessionId = (req.session as any)?.session?.id ?? 'unknown';
  const { bytes, fileName, mimeType, watermarkId } = await buildWorkingCopy(evidence, user.id, sessionId);
  const deliveredSha256 = createHash('sha256').update(bytes).digest('hex');
  await recordDownload({ ...receipt, deliveredSha256, watermarkId, sizeBytes: BigInt(bytes.length) });

  // Encodes names a header cannot carry as written (Hindi, quotes); sets a type that is replaced below.
  res.attachment(fileName);
  res.set({
    'Content-Type': mimeType,
    'Cache-Control': 'no-store',
    'X-Watermark': watermarkId ? 'invisible' : 'none',
    ...(watermarkId ? { 'X-Watermark-Id': watermarkId.slice(0, 8) } : {}),
    ...(stepUpRequired ? { 'X-Step-Up-Required': '1' } : {}),
  });
  res.send(bytes);
}

export async function verifyEvidence(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const evidence = await prisma.evidenceFile.findUnique({
    where: { id },
    include: { artifacts: { select: { id: true, kind: true, storageKey: true, sha256: true } } },
  });
  if (!evidence) {
    throw AppError.notFound(404, 'Evidence not found');
  }
  noteAuditCase(req, evidence.caseId);

  const result = { ...(await checkIntegrity(evidence)), working: 'NOT_CHECKED' as WorkingCheck };
  if (result.stored === 'MISMATCH' || result.stored === 'MISSING') {
    // Locks the file and opens the report about who changed it. The answer below is given even if that fails; the check in the background finds it too.
    await checkStoredFile(id).catch((err: unknown) => logger.error({ err, evidenceFileId: id }, 'a changed file could not be reported'));
  }
  if (result.stored === 'MATCH' && mayOpen(evidence)) {
    result.working = await compareWorkingCopy(id).catch((err: unknown) => (logger.error({ err, evidenceFileId: id }, 'a working copy could not be compared'), 'NOT_CHECKED' as const));
  }
  await audit.record({
    action: 'EVIDENCE_VERIFY',
    actorType: 'USER',
    outcome: 'SUCCESS',
    userId: (req.session?.user as { id?: string } | undefined)?.id,
    caseId: evidence.caseId,
    resourceType: 'evidence',
    resourceId: id,
    metadata: { verified: result.verified, stored: result.stored, ledger: result.ledger, working: result.working },
  });

  const message = !result.verified
    ? 'The file could not be verified.'
    : result.ledgerVerified
      ? 'The stored file matches its recorded fingerprint, and the ledger confirms it.'
      : 'The stored file matches its recorded fingerprint. The ledger does not hold it, so it could not confirm this.';
  AppResponse.ok(res, message, result);
}

export async function reprocessEvidence(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const evidence = await prisma.evidenceFile.findUnique({
    where: { id }
  });

  if (!evidence) throw AppError.notFound(404, 'Evidence not found');

  assertMayReadClosed(evidence);

  // We re-queue it by inserting into outbox
  await queueReading(prisma, evidence);

  await prisma.evidenceFile.update({
    where: { id },
    data: { processingStatus: 'QUEUED' }
  });

  AppResponse.accepted(res, 'Evidence queued for reprocessing', { evidenceId: id });
}

/** Scans a stored file that no scanner has cleared yet. */
export async function rescanEvidenceFile(req: Request, res: Response): Promise<void> {
  const userId = (req.session?.user as { id: string }).id;
  const scanState = await rescan(req.params.id as string, userId);
  AppResponse.ok(res, scanState === 'CLEAN' ? 'The scan found nothing.' : 'The file stays locked.', { scanState });
}

export async function getEvidenceTimeline(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const steps = await prisma.evidenceStageLog.findMany({ where: { evidenceFileId: id }, orderBy: { startedAt: 'asc' } });
  // What a step found is shown with the file details, not in the list of steps. How many pages are read is.
  const timeline = steps.map(({ metrics, ...step }) => ({ ...step, progress: step.stage === 'READ_PAGES' ? metrics : null }));

  AppResponse.ok(res, 'Evidence timeline retrieved', { timeline });
}
