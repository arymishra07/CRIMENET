import prisma from '../lib/db.js';
import { audit } from '../audit/audit.service.js';

export async function logUnmaskAction({ personId, personCaseId, caseId, userId, reason, authorisation, sessionId }: {
  personId: string; personCaseId: string; caseId: string; userId: string; reason: string; authorisation?: string; sessionId?: string;
}) {
  // First on record, then shown: an entry that cannot be written stops the answer.
  await audit.record({
    action: 'UNMASK_PERSON',
    actorType: 'USER',
    userId,
    caseId,
    resourceType: 'Person',
    resourceId: personId,
    outcome: 'SUCCESS',
    metadata: { reason, authorisation }
  });

  return prisma.personUnmaskLog.create({
    data: { personCaseId, unmaskedById: userId, unmaskReason: reason, authorisation, sessionId }
  });
}
