import type { Request, Response } from 'express';
import { sessionUser } from '../auth/session-user.js';
import { recordAuthority } from '../finance/authority.service.js';
import { checkInvoiceTotal, checkStatementBalance } from '../finance/comparison.service.js';
import { authorityBodySchema, comparisonBodySchema } from '../finance/finance.schemas.js';
import { getFinding } from '../provenance/provenance-view.service.js';
import { AppResponse } from '../types/app-response.js';

export async function compareAmounts(req: Request, res: Response): Promise<void> {
  const body = comparisonBodySchema.parse(req.body ?? {});
  const who = { caseId: req.params.caseId as string, officerId: sessionUser(req).id };
  const { findingId, replayed } = body.check === 'INVOICE_TOTAL'
    ? await checkInvoiceTotal({ ...who, ...body })
    : await checkStatementBalance({ ...who, ...body });
  const finding = await getFinding(findingId);
  if (replayed) AppResponse.ok(res, 'Nothing has changed since this comparison was made', finding);
  else AppResponse.created(res, 'Comparison made', finding);
}

export async function setAuthority(req: Request, res: Response): Promise<void> {
  const body = authorityBodySchema.parse(req.body ?? {});
  const recorded = await recordAuthority({
    ...body, caseId: req.params.caseId as string, evidenceFileId: req.params.evidenceFileId as string, officerId: sessionUser(req).id,
  });
  AppResponse.created(res, 'Recorded who this file comes from', recorded);
}
