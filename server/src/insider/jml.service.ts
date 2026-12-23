import crypto from 'crypto';
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { AppError } from '../types/app-error.js';
import { logger } from '../utils/logger.js';
import { demandFromAccount } from '../auth/demand-authenticator.service.js';
import { RecertificationStatus, Role } from '../generated/prisma/client.js';

export type PersonnelEventType = 'transfer' | 'promotion' | 'suspension' | 'clearance_lost' | 'retirement';

export interface PersonnelEventPayload {
  userId: string;
  eventType: PersonnelEventType;
  effectiveDate: string;
  newStationId?: string;
  newRole?: string;
}

async function updateAccount(userId: string, reason: PersonnelEventType, data: { policeStationId: string } | { role: Role }): Promise<void> {
  const { email, twoFactorEnabled } = await prisma.user.update({ where: { id: userId }, data, select: { email: true, twoFactorEnabled: true } });
  // Without an address the filter would match every invitation.
  if (email) await prisma.invitedUser.updateMany({ where: { email }, data });
  if (twoFactorEnabled) await demandFromAccount(userId, { reason });
}

export class JmlService {
  /**
   * Validates the webhook signature using HMAC-SHA256.
   */
  public static verifyWebhookSignature(payloadStr: string, signatureHeader: string): boolean {
    const secret = env.JML_WEBHOOK_SECRET;
    if (!secret) {
      logger.warn('JML_WEBHOOK_SECRET not configured. Personnel webhooks are refused.');
      return false;
    }
    const expected = Buffer.from(crypto.createHmac('sha256', secret).update(payloadStr).digest('hex'));
    const received = Buffer.from(signatureHeader);
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  }

  /**
   * Process a personnel event (Mover/Leaver).
   */
  public static async processPersonnelEvent(event: PersonnelEventPayload) {
    const { userId, eventType, newStationId, newRole } = event;

    logger.info(`Processing JML event ${eventType} for user ${userId}`);

    // All events imply revoking current temporary access.
    // Suspensions and retirements imply full lockdown.
    const isLeaver = eventType === 'suspension' || eventType === 'clearance_lost' || eventType === 'retirement';

    // 1. Revoke active temporary grants (viewer tokens, break-glass)
    await prisma.viewerToken.deleteMany({
      where: { userId },
    });
    // Break glass grants expiry could be updated, but they are hard-deleted or expired? We can just set expiry to now.
    await prisma.breakGlassGrant.updateMany({
      where: { userId, expiresAt: { gt: new Date() } },
      data: { expiresAt: new Date() },
    });

    // 2. For leavers, revoke case assignments and disable the user.
    if (isLeaver) {
      await prisma.caseAssignment.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await prisma.user.update({
        where: { id: userId },
        data: {
          banned: true,
          banReason: `Automated JML event: ${eventType}`,
        },
      });
      
      // Also unregister devices
      await prisma.registeredDevice.deleteMany({
        where: { userId },
      });
    }

    // 3. For movers (transfer, promotion). The invitation changes too: every sign-in copies the
    // role and station from it, and would put the old ones back.
    if (eventType === 'transfer') {
      // Create a recertification campaign for the new station or specific user
      if (newStationId) {
        await updateAccount(userId, eventType, { policeStationId: newStationId });
        
        // Optionally trigger a 24h recertification campaign
        await prisma.recertificationCampaign.create({
          data: {
            name: `Transfer Recertification - User ${userId}`,
            stationId: newStationId,
            status: RecertificationStatus.PENDING,
          },
        });
      }
    }

    if (eventType === 'promotion' && newRole) {
      await updateAccount(userId, eventType, { role: newRole as Role });
    }

    // 4. Sign the account out last, so that a session opened meanwhile has the old rights for no longer.
    await prisma.session.deleteMany({
      where: { userId },
    });
  }

  /**
   * Job: Disable dormant accounts.
   */
  public static async disableDormantAccounts() {
    const days = env.DORMANT_DAYS_THRESHOLD;
    const thresholdDate = new Date();
    thresholdDate.setDate(thresholdDate.getDate() - days);

    // The audit log is asked, not the sessions: those are deleted at every sign-out.
    const signedIn = await prisma.auditLog.findMany({
      where: { action: 'LOGIN', createdAt: { gte: thresholdDate }, userId: { not: null } },
      select: { userId: true },
      distinct: ['userId'],
    });

    const dormantUsers = await prisma.user.findMany({
      where: {
        id: { notIn: signedIn.map((entry) => entry.userId as string) },
        createdAt: { lt: thresholdDate },
        banned: false,
      },
    });

    for (const user of dormantUsers) {
      logger.info(`Disabling dormant account: ${user.id}`);
      await prisma.user.update({
        where: { id: user.id },
        data: {
          banned: true,
          banReason: `Dormant for ${days} days`,
        },
      });
    }

    return dormantUsers.length;
  }
}
