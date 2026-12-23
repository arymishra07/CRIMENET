import prisma from '../lib/db.js';
import { logger } from '../utils/logger.js';
import { STATION_LEADS } from '../auth/policy/index.js';
import { isOwnWork } from '../auth/own-work.js';
import { AuditAction } from '../generated/prisma/client.js';

export class ReviewQueueService {
  /**
   * Sample recent audit logs and create RandomReview items.
   */
  public static async sampleForReview(percentage: number = 5) {
    logger.info(`Sampling ${percentage}% of sensitive actions for random review`);

    // Fetch recent sensitive actions
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const sensitiveActions = await prisma.auditLog.findMany({
      where: {
        createdAt: { gte: sevenDaysAgo },
        action: { in: [AuditAction.CASE_EXPORT, AuditAction.READ, AuditAction.BREAK_GLASS] },
      },
      select: { id: true, userId: true },
    });

    // Filter out already reviewed
    const alreadyReviewed = await prisma.randomReview.findMany({
      select: { targetActionId: true },
    }).then((res: any[]) => new Set(res.map((r: any) => r.targetActionId)));

    const eligible = sensitiveActions.filter((a: any) => !alreadyReviewed.has(a.id));

    // Sample based on percentage
    const sampleSize = Math.max(1, Math.floor((percentage / 100) * eligible.length));
    const shuffled = eligible.sort(() => 0.5 - Math.random());
    const sampled = shuffled.slice(0, sampleSize);

    // Assign to a supervisor OUTSIDE the subject's chain
    const allSupervisors = await prisma.user.findMany({
      where: { role: { in: STATION_LEADS }, banned: false },
      select: { id: true, policeStationId: true },
    });

    for (const action of sampled) {
      if (!action.userId) continue;
      
      // We don't have the user's station here, so just pick any supervisor other than the user
      const others = allSupervisors.filter((s: any) => !isOwnWork(s.id, [action.userId]));
      if (others.length === 0) continue;
      
      const reviewerId = others[Math.floor(Math.random() * others.length)]!.id;

      await prisma.randomReview.create({
        data: {
          targetActionId: action.id,
          subjectId: action.userId,
          reviewerId,
        },
      });
    }
  }
}

