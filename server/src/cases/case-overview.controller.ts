import type { Request, Response } from 'express';
import prisma from '../lib/db.js';
import { AppResponse } from '../types/app-response.js';
import { sessionUser } from '../auth/session-user.js';
import { logAuditAction } from '../audit/audit.service.js';
import { shownNames } from '../sensitive/shown-names.js';
import { getCaseOverview } from './case-overview.service.js';
import { journalEntryBodySchema } from './case-overview.schemas.js';

export async function getOverview(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  const user = sessionUser(req);
  const overview = await getCaseOverview(caseId, user, await shownNames(req, caseId));

  // The route logs the read of this case; each other case that is shown gets its own entry.
  for (const linked of overview.linkedCases?.items ?? []) {
    await logAuditAction({
      userId: user.id,
      action: 'READ',
      caseId: linked.id,
      resourceType: 'case',
      resourceId: linked.id,
      metadata: { via: 'linked-case', fromCaseId: caseId },
    });
  }

  AppResponse.ok(res, 'Case overview fetched successfully.', overview);
}

export async function addJournalEntry(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  const user = sessionUser(req);
  const { kind, summary, refs } = journalEntryBodySchema.parse(req.body);

  const entry = await prisma.caseJournalEntry.create({
    data: { caseId, userId: user.id, kind, summary, refs },
  });
  await logAuditAction({
    userId: user.id,
    action: 'CASE_UPDATE',
    caseId,
    resourceType: 'case-journal',
    resourceId: entry.id,
  });

  AppResponse.created(res, 'Journal entry recorded.', entry);
}
