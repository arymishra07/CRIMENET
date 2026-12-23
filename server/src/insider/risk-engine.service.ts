import prisma from '../lib/db.js';
import { logger } from '../utils/logger.js';

export interface RiskFactors {
  searchVolumeRatio?: number; // searches vs peer median
  unassignedAttempts?: number;
  offHoursUse?: number;
  blindHitRatio?: number;
  deniedRequestRatio?: number;
  fastApprovals?: number;
  approveAllRate?: number;
  tripwireHits?: number;
  watermarkTraces?: number;
  failedMfa?: number;
  newDeviceIp?: number;
}

export class RiskEngineService {
  /**
   * Run the risk engine for all active users.
   */
  public static async evaluateAllUsers() {
    logger.info('Running risk engine for all users...');
    
    const users = await prisma.user.findMany({
      where: { banned: false },
      select: { id: true, role: true, policeStationId: true },
    });

    // Partial: only refused case reads and decoy hits are scored. No comparison with peers yet.
    for (const user of users) {
      const factors: RiskFactors = {
        unassignedAttempts: await this.countUnassignedAttempts(user.id),
        tripwireHits: await this.countTripwireHits(user.id),
      };

      let score = 0;
      score += (factors.unassignedAttempts || 0) * 10;
      score += (factors.tripwireHits || 0) * 50;

      let band = 'LOW';
      if (score > 20) band = 'MEDIUM';
      if (score > 50) band = 'HIGH';

      await prisma.userRiskScore.create({
        data: {
          userId: user.id,
          score,
          band,
          factors: factors as any,
        },
      });
    }
  }

  private static async countUnassignedAttempts(userId: string): Promise<number> {
    // Count audit logs where action was read case and access was denied due to assignment
    return prisma.auditLog.count({
      where: {
        userId,
        // Using a generic representation of denied case views
        action: 'READ',
        resourceType: 'case',
        outcome: 'DENIED' as any,
      },
    });
  }

  private static async countTripwireHits(userId: string): Promise<number> {
    return prisma.tripwireHit.count({
      where: { 
        hitByUserId: userId 
      },
    });
  }
}
