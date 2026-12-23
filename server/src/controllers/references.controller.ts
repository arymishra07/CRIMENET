import type { Request, Response } from 'express';
import { sessionUser } from '../auth/session-user.js';
import { findingsOfRun } from '../provenance/provenance-view.service.js';
import { referenceBodySchema, referenceCheckBodySchema } from '../references/reference.schemas.js';
import { checkAgainstReference, listReferences, recordReference } from '../references/reference.service.js';
import { AppResponse } from '../types/app-response.js';

export async function getReferences(req: Request, res: Response): Promise<void> {
  AppResponse.ok(res, 'Authorised references of this case', await listReferences(req.params.caseId as string));
}

export async function addReference(req: Request, res: Response): Promise<void> {
  const reference = await recordReference(req.params.caseId as string, referenceBodySchema.parse(req.body ?? {}), sessionUser(req).id);
  AppResponse.created(res, 'Recorded as an authorised reference', reference);
}

export async function compareWithReference(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  const { runId, replayed } = await checkAgainstReference(caseId, referenceCheckBodySchema.parse(req.body ?? {}), sessionUser(req).id);
  const findings = await findingsOfRun(caseId, runId);
  if (replayed) AppResponse.ok(res, 'Nothing has changed since this comparison was made', findings);
  else AppResponse.created(res, 'Compared with the reference', findings);
}
