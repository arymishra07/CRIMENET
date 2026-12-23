import express from 'express';
import type { Pool } from 'pg';

const VALID_RESOURCES = new Set([
  'FACE_SEARCH_CROSS_STATION',
  'BULK_FINANCIAL_ACCESS',
  'CROSS_STATION_ENTITY_RESOLUTION',
  'CROSS_CASE_ER',
  'TOWER_DUMP',
  'SENSITIVE_PERSON_PROFILE',
  'EXPORT_CASE_DATA',
]);

export function createWarrantRouter(pool: Pool) {
  const router = express.Router();

  router.post('/grant', async (req, res) => {
    const { caseId, resource, grantedToId, grantedById, legalBasis, orderReference, expiresAt, ledgerEntrySeq } = req.body as Record<string, unknown>;
    if (!caseId || !resource || !grantedToId || !grantedById) {
      return res.status(400).json({ error: 'caseId, resource, grantedToId, grantedById are required' });
    }
    if (!VALID_RESOURCES.has(resource as string)) {
      return res.status(400).json({ error: 'Invalid resource. Must be one of: ' + [...VALID_RESOURCES].join(', ') });
    }
    if (grantedToId === grantedById) {
      return res.status(400).json({ error: 'approver and requester must be different users' });
    }
    try {
      const result = await pool.query(
        'INSERT INTO warrant_access (case_id, resource, granted_to_id, granted_by_id, legal_basis, order_reference, expires_at, ledger_entry_seq) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, granted_at',
        [caseId, resource, grantedToId, grantedById, legalBasis ?? null, orderReference ?? null, expiresAt ?? null, ledgerEntrySeq ?? null]
      );
      return res.status(201).json({ id: result.rows[0].id, grantedAt: result.rows[0].granted_at, status: 'ACTIVE' });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/revoke/:id', async (req, res) => {
    const { id } = req.params as { id: string };
    try {
      const result = await pool.query(
        "UPDATE warrant_access SET status = 'REVOKED', revoked_at = now() WHERE id = $1::uuid AND status = 'ACTIVE' RETURNING id",
        [id]
      );
      if (result.rowCount === 0) return res.status(404).json({ error: 'Warrant not found or already revoked' });
      return res.json({ id, status: 'REVOKED' });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/verify', async (req, res) => {
    const { caseId, resource, userId } = req.query as Record<string, string>;
    if (!caseId || !resource || !userId) {
      return res.status(400).json({ error: 'caseId, resource, userId query params required' });
    }
    try {
      const result = await pool.query(
        "SELECT id, ledger_entry_seq, expires_at, status FROM warrant_access WHERE case_id = $1 AND resource = $2 AND granted_to_id = $3 AND status = 'ACTIVE' ORDER BY granted_at DESC LIMIT 1",
        [caseId, resource, userId]
      );
      if (result.rows.length === 0) {
        return res.json({ hasAccess: false, reason: 'No active warrant found' });
      }
      const row = result.rows[0];
      if (row.expires_at && new Date(row.expires_at) < new Date()) {
        await pool.query("UPDATE warrant_access SET status = 'EXPIRED' WHERE id = $1::uuid", [row.id]);
        return res.json({ hasAccess: false, reason: 'Warrant expired' });
      }
      return res.json({ hasAccess: true, warrantId: row.id, ledgerEntrySeq: row.ledger_entry_seq, expiresAt: row.expires_at });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  return router;
}
