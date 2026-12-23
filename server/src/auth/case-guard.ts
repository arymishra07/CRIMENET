/**
 * Case-level authorisation for handlers. A refusal is written to the audit log
 * against the case that was asked for.
 */
import { AppError } from '../types/app-error.js';
import { logAuditAction } from '../audit/audit.service.js';
import { alreadyAudited } from '../audit/denial-marks.js';
import { requireCaseAccess } from './case-access.service.js';
import type { SessionUser } from './session-user.js';

export async function authoriseCase(user: SessionUser, caseId: string, action: string): Promise<void> {
  try {
    await requireCaseAccess(user, caseId, action);
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 403) {
      await logAuditAction({
        userId: user.id,
        action: 'PERMISSION_DENIED',
        outcome: 'DENIED',
        caseId,
        resourceType: 'case',
        resourceId: caseId,
        metadata: { attempted: action },
      });
      alreadyAudited(error);
    }
    throw error;
  }
}
