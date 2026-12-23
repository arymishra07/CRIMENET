/** POST /api/evidence/:id/unlock. The password is used once and goes nowhere else: not to the store, the logs or the job. */
import type { Request, Response } from 'express';
import { openWithPassword } from '../evidence/copies/opened-pdf.js';
import { caseIdOfEvidence } from '../evidence/evidence-access.js';
import { noteAuditCase } from '../middleware/audit.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { unlockBodySchema } from '../validations/import.validation.js';

export async function unlockPdf(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const { password } = unlockBodySchema.parse(req.body ?? {});
  const caseId = await caseIdOfEvidence(id);
  if (caseId) noteAuditCase(req, caseId);
  await openWithPassword(id, password);
  AppResponse.accepted(res, 'The file was opened and is being read', { evidenceId: id });
}
