/** What every download of one evidence file has to pass, in this order, before its bytes are read. */
import type { Request } from 'express';
import { resolveEvidenceAccess } from '../access/access-grant.service.js';
import { sessionUser } from '../auth/session-user.js';
import { assertMayOpen } from '../evidence/scan-state.js';
import prisma from '../lib/db.js';
import { noteAuditCase } from '../middleware/audit.middleware.js';
import { AppError } from '../types/app-error.js';
import { checkBudget } from './download-budget.service.js';
import { checkNetworkFence } from './network-fence.service.js';
import { checkTripwire } from './tripwire.service.js';

export async function fileToDownload(req: Request) {
  const id = req.params.id as string;
  const user = sessionUser(req);
  const { grantId = null } = await resolveEvidenceAccess(user, id, 'DOWNLOAD');

  const evidence = await prisma.evidenceFile.findUnique({
    where: { id },
    include: { case: { select: { classification: true } } },
  });
  if (!evidence) throw AppError.notFound(404, 'Evidence not found');
  noteAuditCase(req, evidence.caseId);
  assertMayOpen(evidence);

  const { classification } = evidence.case;
  const ip = (req.ip ?? '0.0.0.0').replace('::ffff:', '');
  await checkNetworkFence({ userId: user.id, classification, ip });
  await checkTripwire({ resourceType: 'EVIDENCE_FILE', resourceId: id, userId: user.id, userRole: user.role, action: 'DOWNLOAD' });
  const { stepUpRequired } = await checkBudget(user.id, user.role, evidence.sizeBytes as bigint, classification);
  return { evidence, user, stepUpRequired, receipt: { userId: user.id, evidenceFileId: id, caseId: evidence.caseId, grantId, role: user.role, classification } };
}
