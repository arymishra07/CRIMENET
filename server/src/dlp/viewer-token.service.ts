/**
 * X2 — Viewer Token Service
 *
 * Issues single-use viewer session tokens for the secure tile viewer.
 * Each token is bound to: userId, evidenceFileId, sessionId, IP hash, UA.
 * TTL: DLP_VIEWER_TOKEN_TTL_S (default 60 s).
 *
 * The client never receives a presigned S3 URL. Instead it receives a
 * viewer session describing tile count, watermark profile, and expiry.
 * Tile requests carry the token id; the server validates and marks used.
 */
import { createHash, randomBytes } from 'crypto';
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { AppError } from '../types/app-error.js';
import { logAuditAction } from '../audit/audit.service.js';

export interface ViewerSession {
  tokenId: string;
  evidenceFileId: string;
  /** Null when the number of pages is not known. */
  totalPages: number | null;
  watermarkProfile: string; // Human-readable label for UI
  expiresAt: Date;
  remainingViews?: number;
}

export function hashIp(ip: string): string {
  return createHash('sha256').update(ip + 'dlp-salt').digest('hex').slice(0, 16);
}

/**
 * Issue a new viewer token for evidence. Caller must have already passed
 * resolveEvidenceAccess(user, evidenceFileId, 'VIEW').
 */
export async function issueViewerToken(opts: {
  userId: string;
  evidenceFileId: string;
  sessionId: string;
  ip: string;
  userAgent: string;
  totalPages: number | null;
  watermarkLabel: string;
}): Promise<ViewerSession> {
  const ttlMs = env.DLP_VIEWER_TOKEN_TTL_S * 1000;
  const expiresAt = new Date(Date.now() + ttlMs);

  const token = await prisma.viewerToken.create({
    data: {
      userId: opts.userId,
      evidenceFileId: opts.evidenceFileId,
      sessionId: opts.sessionId,
      ipHash: hashIp(opts.ip),
      userAgent: opts.userAgent.slice(0, 512),
      totalPages: opts.totalPages ?? 0, // the column holds 0 for "not known"
      expiresAt,
    },
  });

  await logAuditAction({
    userId: opts.userId,
    action: 'VIEWER_TOKEN_ISSUED',
    resourceType: 'evidence',
    resourceId: opts.evidenceFileId,
    metadata: { tokenId: token.id, totalPages: opts.totalPages, expiresAt },
  });

  return {
    tokenId: token.id,
    evidenceFileId: opts.evidenceFileId,
    totalPages: opts.totalPages,
    watermarkProfile: opts.watermarkLabel,
    expiresAt,
  };
}

/**
 * Consume a viewer token for a tile request. Single-use — marks usedAt.
 * Throws 403 if token is expired, already used, or binding mismatch.
 */
export async function consumeViewerToken(opts: {
  tokenId: string;
  userId: string;
  ip: string;
  userAgent: string;
}): Promise<{ evidenceFileId: string; totalPages: number }> {
  const token = await prisma.viewerToken.findUnique({ where: { id: opts.tokenId } });

  if (!token) throw AppError.forbidden(403, 'Viewer token not found or expired.');
  if (token.userId !== opts.userId) throw AppError.forbidden(403, 'Token user mismatch.');
  if (token.usedAt) throw AppError.forbidden(403, 'Viewer token has already been used.');
  if (token.expiresAt < new Date()) throw AppError.forbidden(403, 'Viewer token has expired.');

  // Binding validation — IP hash and UA must match
  const ipHash = hashIp(opts.ip);
  if (token.ipHash !== ipHash) throw AppError.forbidden(403, 'Viewer token IP binding mismatch.');
  const uaMatch = token.userAgent === opts.userAgent.slice(0, 512);
  if (!uaMatch) throw AppError.forbidden(403, 'Viewer token user-agent binding mismatch.');

  // Claim the token in one statement: of two requests that both read it unused, only one updates a row.
  const claimed = await prisma.viewerToken.updateMany({
    where: { id: opts.tokenId, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (claimed.count !== 1) throw AppError.forbidden(403, 'Viewer token has already been used.');

  await logAuditAction({
    userId: opts.userId,
    action: 'EVIDENCE_VIEW_TILE',
    resourceType: 'evidence',
    resourceId: token.evidenceFileId,
    metadata: { tokenId: opts.tokenId },
  });

  return { evidenceFileId: token.evidenceFileId, totalPages: token.totalPages };
}

/**
 * Clean up expired unused tokens (called periodically by Inngest job).
 * Returns the number of tokens deleted.
 */
export async function pruneExpiredTokens(): Promise<number> {
  const result = await prisma.viewerToken.deleteMany({
    where: { expiresAt: { lt: new Date() }, usedAt: null },
  });
  return result.count;
}
