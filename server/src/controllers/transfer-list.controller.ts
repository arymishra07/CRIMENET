/** The transfers and the accounts of one case themselves. The case comes from the path. */
import type { Request, Response } from 'express';
import { audit } from '../audit/audit.service.js';
import { sessionUser } from '../auth/session-user.js';
import { TransferFilterSchema, TransferListQuerySchema } from '../money/transfer-list.schemas.js';
import { caseAccounts, listTransfers, transfersCsv } from '../money/transfer-list.service.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';

const BAD_FILTER = 'One of the filters cannot be read. Check the amounts and the dates.';
const caseOf = (req: Request) => req.params.id as string;

const entry = (req: Request, metadata: Record<string, unknown>) => ({
  actorType: 'USER' as const, outcome: 'SUCCESS' as const, userId: sessionUser(req).id, caseId: caseOf(req), resourceType: 'transaction', metadata,
});

export async function getTransfers(req: Request, res: Response) {
  const query = TransferListQuerySchema.safeParse(req.query);
  if (!query.success) throw AppError.badRequest(400, BAD_FILTER);
  await audit.recordRead({ action: 'READ', ...entry(req, { list: 'transfers', ...query.data }) });
  AppResponse.ok(res, 'Transfers of this case', await listTransfers(caseOf(req), query.data));
}

export async function downloadTransfers(req: Request, res: Response) {
  const filter = TransferFilterSchema.safeParse(req.query);
  if (!filter.success) throw AppError.badRequest(400, BAD_FILTER);
  const { csv, rows, total } = await transfersCsv(caseOf(req), filter.data);
  // Written before the file is sent: a list that nobody knows of must not leave.
  await audit.record({ action: 'EXPORT', ...entry(req, { ...filter.data, rows, total }) });
  res.setHeader('Content-Disposition', 'attachment; filename="transfers.csv"');
  res.setHeader('Cache-Control', 'no-store');
  res.type('text/csv; charset=utf-8').send(csv);
}

export async function getAccounts(req: Request, res: Response) {
  await audit.recordRead({ action: 'READ', ...entry(req, { list: 'accounts' }) });
  AppResponse.ok(res, 'Accounts in the transfers of this case', await caseAccounts(caseOf(req)));
}
