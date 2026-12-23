/** The call records of one case themselves, and what stands on their days and cells. The case comes from the path. */
import type { Request, Response } from 'express';
import { audit } from '../audit/audit.service.js';
import { sessionUser } from '../auth/session-user.js';
import { CallFilterSchema, CallListQuerySchema, DailyCallsRequestSchema } from '../cdr/call-list.schemas.js';
import { callsCsv, caseCells, dailyCalls, listCalls } from '../cdr/call-list.service.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';

const BAD_FILTER = 'One of the filters cannot be read. Check the numbers and the dates.';
const caseOf = (req: Request) => req.params.caseId as string;

const recordQuery = (req: Request, metadata: Record<string, unknown>) =>
  audit.recordRead({
    action: 'CDR_QUERY', actorType: 'USER', outcome: 'SUCCESS', userId: sessionUser(req).id,
    caseId: caseOf(req), resourceType: 'call_record', metadata,
  });

export async function getCalls(req: Request, res: Response) {
  const query = CallListQuerySchema.safeParse(req.query);
  if (!query.success) throw AppError.badRequest(400, BAD_FILTER);
  await recordQuery(req, { analysis: 'calls', ...query.data });
  AppResponse.ok(res, 'Calls of this case', await listCalls(caseOf(req), query.data));
}

export async function downloadCalls(req: Request, res: Response) {
  const filter = CallFilterSchema.safeParse(req.query);
  if (!filter.success) throw AppError.badRequest(400, BAD_FILTER);
  const { csv, rows, total } = await callsCsv(caseOf(req), filter.data);
  // Written before the file is sent: a list that nobody knows of must not leave.
  await audit.record({
    action: 'EXPORT', actorType: 'USER', outcome: 'SUCCESS', userId: sessionUser(req).id,
    caseId: caseOf(req), resourceType: 'call_record', metadata: { ...filter.data, rows, total },
  });
  res.setHeader('Content-Disposition', 'attachment; filename="calls.csv"');
  res.setHeader('Cache-Control', 'no-store');
  res.type('text/csv; charset=utf-8').send(csv);
}

export async function getDailyCalls(req: Request, res: Response) {
  const body = DailyCallsRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, BAD_FILTER);
  await recordQuery(req, { analysis: 'daily', ...body.data });
  AppResponse.ok(res, 'First and last call of each day', await dailyCalls(caseOf(req), body.data.target, body.data.range));
}

export async function getCells(req: Request, res: Response) {
  await recordQuery(req, { analysis: 'cells' });
  AppResponse.ok(res, 'Cells in this case', await caseCells(caseOf(req)));
}
