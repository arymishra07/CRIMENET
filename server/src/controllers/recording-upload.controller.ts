/** Large recordings that arrive in parts. */
import type { Request, Response } from 'express';
import { sessionUser } from '../auth/session-user.js';
import { sha256Hex, startUploadBody, type UploadView } from '../evidence/recording-upload/recording-upload.schemas.js';
import * as uploads from '../evidence/recording-upload/recording-upload.service.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { addsOnly, getsReceipts, ONLY_THE_FILE } from '../uploads/upload-receipts.js';

const idOf = (req: Request) => req.params.uploadId as string;

/** Who gets receipts is told how the sending goes, and not what the case holds: whether the file was there before says something about it. */
const shownTo = <T extends UploadView>(req: Request, view: T): T => (getsReceipts(sessionUser(req).role) ? { ...view, evidence: null } : view);

export async function startRecordingUpload(req: Request, res: Response): Promise<void> {
  const asked = startUploadBody.parse(req.body ?? {});
  const user = sessionUser(req);
  if (addsOnly(user.role) && (asked.sourceType || asked.collection)) throw AppError.forbidden(403, ONLY_THE_FILE);
  AppResponse.created(res, 'Upload started', shownTo(req, await uploads.startUpload(req.params.caseId as string, user.id, asked)));
}

export async function listRecordingUploads(req: Request, res: Response): Promise<void> {
  const list = await uploads.listUploads(req.params.caseId as string, sessionUser(req).id);
  AppResponse.ok(res, 'Your uploads of this case', { ...list, uploads: list.uploads.map((one) => shownTo(req, one)) });
}

export async function getRecordingUpload(req: Request, res: Response): Promise<void> {
  AppResponse.ok(res, 'Upload', shownTo(req, await uploads.readUpload(idOf(req), sessionUser(req).id)));
}

export async function putRecordingPart(req: Request, res: Response): Promise<void> {
  const sha256 = sha256Hex.safeParse(req.headers['x-part-sha256']);
  if (!sha256.success) throw AppError.badRequest(400, 'Send the SHA-256 of the part in the header X-Part-SHA256.');
  const part = { number: Number(req.params.number), sha256: sha256.data, length: Number(req.headers['content-length']), body: req };
  AppResponse.ok(res, 'Part received', await uploads.receivePart(idOf(req), sessionUser(req).id, part));
}

export async function finishRecordingUpload(req: Request, res: Response): Promise<void> {
  AppResponse.accepted(res, 'All parts are here. The file is being checked and is not evidence yet.', shownTo(req, await uploads.finishUpload(idOf(req), sessionUser(req).id)));
}

export async function cancelRecordingUpload(req: Request, res: Response): Promise<void> {
  AppResponse.ok(res, 'Upload cancelled', shownTo(req, await uploads.cancelUpload(idOf(req), sessionUser(req).id)));
}
