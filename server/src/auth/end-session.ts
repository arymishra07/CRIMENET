/** Ends one session and writes down why. Deleted, so that the sign-in endpoints refuse it as well. */
import prisma from '../lib/db.js';
import { logAuditAction } from '../audit/audit.service.js';
import { logger } from '../utils/logger.js';

export async function endSession(sessionId: string, userId: string, reason: string): Promise<void> {
  try {
    const { count } = await prisma.session.deleteMany({ where: { id: sessionId } });
    // Requests sent together find it gone after the first one.
    if (count === 0) return;
    await logAuditAction({ userId, action: 'LOGOUT', resourceType: 'user', resourceId: userId, metadata: { sessionId, reason } });
  } catch (err) {
    // The request is refused either way.
    logger.error(err, '[auth] an ended session was not deleted or recorded');
  }
}
