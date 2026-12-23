/**
 * Which audit entries someone may read. The policy gives a supervisor their own station: entries
 * about cases they may see, and entries about no case made by officers of their station.
 */
import prisma from '../lib/db.js';
import { buildCaseScope, type CaseUser } from '../auth/case-access.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export async function auditScope(user: CaseUser): Promise<Prisma.AuditLogWhereInput> {
  if (user.role === 'ADMIN' || user.role === 'AUDIT_LOGGER') return {};
  const cases = await prisma.case.findMany({ where: await buildCaseScope(user), select: { id: true } });
  return {
    OR: [
      { caseId: { in: cases.map((row) => row.id) } },
      { caseId: null, user: { policeStationId: user.policeStationId ?? '__none__' } },
    ],
  };
}
