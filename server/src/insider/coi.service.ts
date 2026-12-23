import crypto from 'crypto';
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { AppError } from '../types/app-error.js';
import { ConflictKind } from '../generated/prisma/client.js';

/**
 * Service for Conflict of Interest (COI) tracking and matching.
 */
export class CoiService {
  /**
   * Hashes a normalized identifier (e.g., name+dob, phone, vehicle plate).
   * We use HMAC-SHA256 with a secret pepper from env to ensure identifiers
   * cannot be brute-forced or exposed in the DB.
   */
  public static hashIdentifier(normalizedIdentifier: string): string {
    const pepper = env.COI_PEPPER;
    if (!pepper) {
      // If no pepper is configured, we fallback to a simple hash but warn.
      // In production, COI_PEPPER is required for strong security.
      console.warn('COI_PEPPER is not configured. Falling back to SHA-256 without pepper.');
      return crypto.createHash('sha256').update(normalizedIdentifier).digest('hex');
    }
    return crypto.createHmac('sha256', pepper).update(normalizedIdentifier).digest('hex');
  }

  /**
   * Normalizes an identifier string (lowercase, alphanumeric only).
   */
  public static normalizeIdentifier(identifier: string): string {
    return identifier.toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  /**
   * Declares a new conflict of interest.
   */
  public static async declareConflict(
    userId: string,
    kind: ConflictKind,
    rawIdentifier: string
  ) {
    const normalized = this.normalizeIdentifier(rawIdentifier);
    const identifierHash = this.hashIdentifier(normalized);

    return prisma.conflictDeclaration.create({
      data: {
        userId,
        kind,
        identifierHash,
      },
    });
  }

  /**
   * Checks if a user has a declared conflict for any of the given identifiers.
   * Silently returns a boolean.
   */
  public static async hasConflict(userId: string, rawIdentifiers: string[]): Promise<boolean> {
    if (rawIdentifiers.length === 0) return false;

    const hashes = rawIdentifiers.map(id => this.hashIdentifier(this.normalizeIdentifier(id)));

    const match = await prisma.conflictDeclaration.findFirst({
      where: {
        userId,
        identifierHash: { in: hashes },
      },
    });

    return !!match;
  }

  /**
   * Checks for a conflict and throws a SecurityAlert (AppError) if found.
   * Use this when assigning cases or granting access.
   */
  public static async assertNoConflict(userId: string, rawIdentifiers: string[]): Promise<void> {
    const conflict = await this.hasConflict(userId, rawIdentifiers);
    if (conflict) {
      throw AppError.forbidden(403, 'Conflict of interest detected. Access denied.');
    }
  }

  /**
   * Yearly re-declaration prompt helper: fetch active declarations.
   */
  public static async getDeclarations(userId: string) {
    return prisma.conflictDeclaration.findMany({
      where: { userId },
      select: {
        id: true,
        kind: true,
        declaredAt: true,
        verifiedAt: true,
        expiresAt: true,
      },
    });
  }
}
