import { Router } from 'express';
import multer from 'multer';
import * as crypto from 'crypto';
import { unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { env } from '../env.js';
import prisma from '../lib/db.js';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { withAudit } from '../middleware/audit.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { AppError } from '../types/app-error.js';
import { ledgerRead } from '../ledger/ledger-read.js';
import { checkExportPackage, type PackageCheck } from '../case-export/export-package.service.js';

const MAX_PACKAGE_BYTES = 500 * 1024 * 1024;

const upload = multer({ defParamCharset: 'utf8', dest: tmpdir(), limits: { fileSize: MAX_PACKAGE_BYTES, files: 1 } }).single('package');

export type LedgerState = 'matches' | 'differs' | 'not_anchored' | 'unavailable';

function exportPublicKey(): string {
  if (!env.EXPORT_SIGNING_PRIVATE_KEY) {
    throw AppError.serviceUnavailable(503, 'Export signing is not configured, so signatures cannot be checked.');
  }
  const privateKey = crypto.createPrivateKey({ key: Buffer.from(env.EXPORT_SIGNING_PRIVATE_KEY, 'base64'), format: 'der', type: 'pkcs8' });
  return (crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');
}

async function ledgerState(exportId: string, manifestHash: string): Promise<LedgerState> {
  try {
    const params = new URLSearchParams({ resourceType: 'CaseExport', resourceId: exportId });
    const entry = await ledgerRead<{ payloadHash: string }>(`/anchor/entry?${params}`);
    if (!entry) return 'not_anchored';
    return entry.payloadHash.toLowerCase() === manifestHash ? 'matches' : 'differs';
  } catch {
    // The package checks stand on their own; say that the ledger part did not run.
    return 'unavailable';
  }
}

export function verdictOf(check: PackageCheck, ledger: LedgerState | null): 'authentic' | 'tampered' | 'unsigned' {
  if (check.signature === 'missing') return 'unsigned';
  const intact = check.signature === 'valid' && check.unexpected.length === 0 && check.files.every((f) => f.status === 'match');
  return intact && ledger !== 'differs' ? 'authentic' : 'tampered';
}

export const exportVerifyRouter = Router();

exportVerifyRouter.use(requireAuth);

// POST /api/exports/verify — is this package exactly what this system signed?
exportVerifyRouter.post('/verify',
  withAudit('READ', 'CaseExport'),
  requirePermission('evidence', 'verify'),
  upload,
  asyncHandler(async (req, res) => {
    const file = req.file;
    if (!file) throw AppError.badRequest(400, 'Attach the export package as "package".');
    try {
      const check = await checkExportPackage(file.path, exportPublicKey());
      const record = await prisma.caseExport.findFirst({
        where: { manifestHash: check.manifestHash },
        select: { id: true, completedAt: true },
      });
      const ledger = record ? await ledgerState(record.id, check.manifestHash) : null;
      AppResponse.ok(res, 'Package checked.', {
        verdict: verdictOf(check, ledger),
        signature: check.signature,
        files: check.files,
        unexpected: check.unexpected,
        manifestHash: check.manifestHash,
        issued: record ? { exportId: record.id, completedAt: record.completedAt?.toISOString() ?? null } : null,
        ledger,
        checkedAt: new Date().toISOString(),
      });
    } finally {
      await unlink(file.path).catch(() => {});
    }
  }),
);
