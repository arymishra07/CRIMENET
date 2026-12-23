/** Who could approve something of this case, for a screen that says what an approval waits for. */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { memberOf } from './case-member.js';
import { STATION_LEADS } from './policy/index.js';

export interface Approver {
  name: string;
  role: string;
}

/**
 * The supervisors and station heads who may decide on this case, without the one who asks: whoever waits for an
 * approval cannot give it. For a RESTRICTED case only those assigned to it. An empty list means that somebody has to
 * be appointed; no approval is skipped for that.
 */
export async function approversOf(caseId: string, askedBy: string): Promise<Approver[]> {
  const found = await prisma.case.findUnique({ where: { id: caseId }, select: { classification: true, policeStationId: true } });
  if (!found) throw AppError.notFound(404, 'No such case.');
  const leads = await prisma.user.findMany({
    where: { role: { in: [...STATION_LEADS] }, banned: { not: true }, id: { not: askedBy } }, select: { id: true, name: true, role: true, policeStationId: true }, orderBy: { name: 'asc' },
  });
  const assigned = await prisma.caseAssignment.findMany({
    where: { caseId, OR: leads.map(({ id }) => ({ ...memberOf(id), role: { notIn: ['UPLOAD_ONLY', 'VIEWER'] } })) }, select: { userId: true },
  });
  return leads
    .filter((lead) => (found.classification !== 'RESTRICTED' && lead.policeStationId === found.policeStationId) || assigned.some(({ userId }) => userId === lead.id))
    .map(({ name, role }) => ({ name, role: role! }));
}
