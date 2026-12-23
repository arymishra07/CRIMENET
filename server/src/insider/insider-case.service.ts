import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { InsiderCaseStatus, InsiderRestrictionType, InsiderRestrictionStatus } from '../generated/prisma/client.js';

export class InsiderCaseService {
  /**
   * Opens a new Insider Case.
   */
  public static async openCase(subjectId: string, openedById: string, silentWatch: boolean = false) {
    return prisma.insiderCase.create({
      data: {
        subjectId,
        openedById,
        silentWatch,
      },
    });
  }

  /**
   * Request a restriction (requires two approvals).
   */
  public static async requestRestriction(caseId: string, type: InsiderRestrictionType) {
    return prisma.insiderRestriction.create({
      data: {
        caseId,
        type,
        status: InsiderRestrictionStatus.PENDING,
      },
    });
  }

  /**
   * Approve a restriction. If it's the second approval, activate it.
   */
  public static async approveRestriction(restrictionId: string, approverId: string) {
    const restriction = await prisma.insiderRestriction.findUnique({ where: { id: restrictionId } });
    if (!restriction) throw AppError.notFound(404, 'Restriction not found');
    if (restriction.status !== InsiderRestrictionStatus.PENDING) {
      throw AppError.badRequest(400, 'Restriction is not pending');
    }

    if (!restriction.approval1Id) {
      return prisma.insiderRestriction.update({
        where: { id: restrictionId },
        data: { approval1Id: approverId },
      });
    } else if (restriction.approval1Id !== approverId && !restriction.approval2Id) {
      return prisma.insiderRestriction.update({
        where: { id: restrictionId },
        data: { 
          approval2Id: approverId,
          status: InsiderRestrictionStatus.ACTIVE,
          startTime: new Date(),
        },
      });
    }

    throw AppError.badRequest(400, 'Already approved by this user or fully approved');
  }

  /**
   * Checks if a user is currently under a specific active restriction.
   */
  public static async isRestricted(userId: string, type: InsiderRestrictionType): Promise<boolean> {
    const active = await prisma.insiderRestriction.findFirst({
      where: {
        case: { subjectId: userId },
        type,
        status: InsiderRestrictionStatus.ACTIVE,
        OR: [
          { endTime: null },
          { endTime: { gt: new Date() } },
        ],
      },
    });
    return !!active;
  }
}
