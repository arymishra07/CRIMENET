/** An FIR given before its case (/api/fir-intakes), and which file is the FIR of a case (/api/cases/:caseId/fir). */
import busboy from 'busboy';
import { createHash } from 'node:crypto';
import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requirePermission } from '../auth/rbac.middleware.js';
import { sessionUser } from '../auth/session-user.js';
import { buildWatermarkText, renderTile } from '../dlp/watermark.service.js';
import { withWorkingCopy } from '../evidence/copies/working-copy.js';
import { asScanned, openIntake } from '../evidence/fir-attach.js';
import { discardIntake, giveFir, intakeOf, waitingIntakes } from '../evidence/fir-intake.service.js';
import { answerFir } from '../evidence/fir-answer.service.js';
import { chooseFir, firOfCase } from '../evidence/fir-of-case.js';
import { chooseFirBody, firAnswerBody, type FirIntakeView } from '../evidence/fir.schemas.js';
import { assertMayOpen } from '../evidence/scan-state.js';
import { requestedPage } from '../evidence/source-place.js';
import prisma from '../lib/db.js';
import { hideNames } from '../sensitive/shown-names.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { AppError } from '../types/app-error.js';
import { readForm } from '../uploads/read-form.js';
import { AppResponse } from '../types/app-response.js';
import { asyncHandler } from '../utils/async-handler.js';

export const firIntakeRouter = Router();
export const caseFirRouter = Router();
firIntakeRouter.use(requireAuth);
caseFirRouter.use(requireAuth);

const intakeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  keyGenerator: (req) => req.session.user.id,
  message: 'Too many FIR uploads. Please wait before uploading more.',
});

/** Who may register a case may give its FIR first. Which intake it is, is settled in the service: only their own. */
const mayRegister = requirePermission('case', 'create');

/** One file. It is read off to its end also when it is refused, or the answer would never reach the browser. */
function oneFile(req: Request): Promise<FirIntakeView> {
  const { id } = sessionUser(req);
  const bb = busboy({ headers: req.headers, limits: { files: 1 }, defParamCharset: 'utf8' });
  return new Promise((resolve, reject) => {
    let given: Promise<FirIntakeView> | undefined;
    bb.on('file', (_name, stream, { filename, mimeType }) => {
      given = filename ? giveFir(id, { stream, fileName: filename, declaredMime: mimeType }) : Promise.reject(AppError.badRequest(400, 'The file has no name'));
      given.catch(() => stream.resume());
    });
    readForm(req, bb).then(async () => (given ? resolve(await given) : reject(AppError.badRequest(400, 'No file was sent')))).catch(reject);
  });
}

firIntakeRouter.post('/',
  withAudit('EVIDENCE_UPLOAD', 'fir_intake'), intakeLimiter, mayRegister,
  asyncHandler(async (req, res) => {
    if (!req.is('multipart/form-data')) throw AppError.badRequest(400, 'Send the FIR as a file');
    AppResponse.created(res, 'The FIR is on record. It waits for its case.', await oneFile(req));
  }),
);

firIntakeRouter.get('/',
  withAudit('READ', 'fir_intake'), mayRegister,
  asyncHandler(async (req, res) => AppResponse.ok(res, 'FIR files waiting for a case', { items: await waitingIntakes(sessionUser(req).id) })),
);

firIntakeRouter.get('/:id',
  withAudit('READ', 'fir_intake'), mayRegister,
  asyncHandler(async (req, res) => AppResponse.ok(res, 'FIR retrieved', await intakeOf(sessionUser(req).id, req.params.id as string))),
);

const signedIn = z.object({
  session: z.object({ id: z.string().optional() }).optional(),
  user: z.object({ name: z.string().optional(), email: z.string().optional(), policeStationId: z.string().nullish() }),
});

/** A page as a picture with the officer's name across it. The file itself is never sent. */
firIntakeRouter.get('/:id/pages/:page',
  withAudit('EVIDENCE_VIEW_TILE', 'fir_intake'), mayRegister,
  asyncHandler(async (req, res) => {
    const intake = await openIntake(sessionUser(req).id, req.params.id as string);
    assertMayOpen(asScanned(intake));
    const page = requestedPage(req.params.page, intake.detectedMimeType === 'application/pdf' ? null : 1);
    const who = signedIn.parse(req.session);
    const station = who.user.policeStationId ? await prisma.policeStation.findUnique({ where: { id: who.user.policeStationId }, select: { name: true } }) : null;
    const ip = (req.ip ?? '0.0.0.0').replace('::ffff:', '');
    const image = await withWorkingCopy(intake.id, (copy) => renderTile({
      ...copy, page,
      watermarkText: buildWatermarkText({
        userName: who.user.name ?? 'Unknown', userEmail: who.user.email ?? 'unknown@unknown', stationName: station?.name ?? 'No station',
        sessionShort: (who.session?.id ?? 'unknown').slice(0, 8), ipHash: createHash('sha256').update(ip).digest('hex').slice(0, 8),
      }),
    }));
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'no-store, no-cache, must-revalidate', 'X-Content-Type-Options': 'nosniff' });
    res.send(image);
  }),
);

firIntakeRouter.delete('/:id',
  withAudit('WRITE', 'fir_intake'), mayRegister,
  asyncHandler(async (req, res) => {
    await discardIntake(sessionUser(req).id, req.params.id as string);
    AppResponse.ok(res, 'The FIR was taken back.', { id: req.params.id });
  }),
);

const ofCase = { caseResolver: (req: { params: Record<string, unknown> }) => Promise.resolve(req.params.caseId as string) };

/** File names and reasons can hold the name of a protected person. */
const withoutNames = hideNames(ofCase.caseResolver);

caseFirRouter.get('/:caseId/fir',
  withAudit('READ', 'evidence'),
  requirePermission('evidence', 'read', ofCase),
  withoutNames,
  asyncHandler(async (req, res) => AppResponse.ok(res, 'FIR of the case retrieved', await firOfCase(req.params.caseId as string))),
);

caseFirRouter.post('/:caseId/fir',
  withAudit('WRITE', 'evidence'),
  requirePermission('evidence', 'upload', ofCase),
  withoutNames,
  asyncHandler(async (req, res) => {
    const { evidenceFileId, reason } = chooseFirBody.parse(req.body);
    AppResponse.created(res, 'The FIR of the case was chosen.', await chooseFir(req.params.caseId as string, evidenceFileId, reason, sessionUser(req).id));
  }),
);

/** An officer says what a file is that looks like an FIR, or was given as one. */
caseFirRouter.post('/:caseId/fir/answers',
  withAudit('WRITE', 'evidence'),
  requirePermission('evidence', 'upload', ofCase),
  withoutNames,
  asyncHandler(async (req, res) => {
    const body = firAnswerBody.parse(req.body);
    AppResponse.created(res, 'The answer is on record.', await answerFir(req.params.caseId as string, body, sessionUser(req).id));
  }),
);
