import { withAudit } from '../middleware/audit.middleware.js';
import { Router } from 'express';
import { asyncHandler } from '../utils/async-handler.js';
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';
import { AppResponse } from '../types/app-response.js';
import { ledgerRead } from '../ledger/ledger-read.js';
import { AppError } from '../types/app-error.js';
import { z } from 'zod';

export const ledgerRouter = Router();

ledgerRouter.use(requireAuth);

// GET /api/ledger/tx-history — paginated, never a full-table scan
ledgerRouter.get('/tx-history',
  withAudit('READ', 'ledger'),
  requirePermission('audit', 'verify'),
  asyncHandler(async (req, res) => {
    const page = typeof req.query.page === 'string' ? req.query.page : '1';
    const limit = typeof req.query.limit === 'string' ? req.query.limit : '50';
    const params = new URLSearchParams({ page, limit });
    const data = await ledgerRead(`/anchor/tx-history?${params}`);
    AppResponse.ok(res, 'Ledger transactions fetched.', data);
  }),
);

// GET /api/ledger/proof/:id — Merkle inclusion proof for a ledger entry
ledgerRouter.get('/proof/:id',
  withAudit('READ', 'ledger'),
  requirePermission('evidence', 'verify'),
  asyncHandler(async (req, res) => {
    const proof = await ledgerRead(`/anchor/proof/${encodeURIComponent(req.params.id as string)}`);
    AppResponse.ok(res, proof ? 'Ledger proof fetched.' : 'No ledger entry found for this ID.', proof);
  }),
);

// GET /api/ledger/verify-entry/:id — recompute one entry: content, link to the previous one, signature
ledgerRouter.get('/verify-entry/:id',
  withAudit('READ', 'ledger'),
  requirePermission('evidence', 'verify'),
  asyncHandler(async (req, res) => {
    const result = await ledgerRead(`/anchor/verify/${encodeURIComponent(req.params.id as string)}`);
    if (!result) throw AppError.notFound(404, 'No ledger entry found for this ID.');
    AppResponse.ok(res, 'Entry checked.', result);
  }),
);

// GET /api/ledger/verify-chain?fromSeq=&toSeq= — the ledger checks at most 10,000 entries at once
ledgerRouter.get('/verify-chain',
  withAudit('READ', 'ledger'),
  requirePermission('audit', 'verify'),
  asyncHandler(async (req, res) => {
    const fromSeq = typeof req.query.fromSeq === 'string' ? req.query.fromSeq : '1';
    const toSeq = typeof req.query.toSeq === 'string' ? req.query.toSeq : String(parseInt(fromSeq, 10) + 9999);
    const params = new URLSearchParams({ fromSeq, toSeq });
    const data = await ledgerRead(`/anchor/verify-chain?${params}`);
    AppResponse.ok(res, 'Chain verification complete.', data);
  }),
);

const verifyHashSchema = z.object({
  resourceType: z.string().min(1),
  resourceId: z.string().min(1),
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/i),
});

// POST /api/ledger/verify-hash — is this the hash anchored for the resource?
ledgerRouter.post('/verify-hash',
  withAudit('READ', 'ledger'),
  requirePermission('evidence', 'verify'),
  asyncHandler(async (req, res) => {
    const { resourceType, resourceId, payloadHash } = verifyHashSchema.parse(req.body);
    const params = new URLSearchParams({ resourceType, resourceId });
    const entry = await ledgerRead<{ seq: number; payloadHash: string; entryHash: string }>(`/anchor/entry?${params}`);
    if (!entry) {
      AppResponse.ok(res, 'Verification complete.', { verified: false, reason: 'No ledger entry found' });
      return;
    }
    AppResponse.ok(res, 'Verification complete.', {
      verified: entry.payloadHash.toLowerCase() === payloadHash.toLowerCase(),
      entryHash: entry.entryHash,
      seq: entry.seq,
    });
  }),
);
