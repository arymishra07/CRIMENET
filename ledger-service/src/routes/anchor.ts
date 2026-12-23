import express from 'express';
import type { Pool } from 'pg';
import { PostgresChainProvider } from '../chain.js';
import type { AnchorInput } from '../chain.js';

const VALID_TYPES = new Set([
  'EVIDENCE_HASH', 'AUDIT_BATCH', 'GRAPH_SNAPSHOT',
  'WARRANT_GRANT', 'WARRANT_REVOKE', 'ARTIFACT_HASH',
  'ER_DECISION', 'EXPORT_MANIFEST', 'ACCESS_DECISION',
  'DOWNLOAD_RECEIPT', 'COURT_ERASURE', 'DIRECT_ACCESS_BATCH',
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createAnchorRouter(pool: Pool) {
  const router = express.Router();
  const chain = new PostgresChainProvider(pool);

  router.post('/', async (req, res) => {
    const { type, resourceType, resourceId, version, payloadHash } = req.body as AnchorInput;
    if (!type || !VALID_TYPES.has(type)) {
      return res.status(400).json({ error: 'Invalid type. Must be one of: ' + [...VALID_TYPES].join(', ') });
    }
    if (!resourceType) return res.status(400).json({ error: 'resourceType is required' });
    if (!payloadHash || !/^[0-9a-f]{64}$/i.test(payloadHash)) {
      return res.status(400).json({ error: 'payloadHash must be a 64-char hex SHA-256 digest' });
    }
    try {
      const result = await chain.anchor({ type, resourceType, resourceId, version, payloadHash });
      if (result.status === 'tamper') {
        return res.status(409).json({
          error: 'TAMPER_DETECTED: A different payloadHash was already anchored for this resource/version.',
          existingSeq: result.existingSeq,
        });
      }
      return res.status(result.status === 'anchored' ? 201 : 200).json({
        status: result.status, seq: result.seq, id: result.id, entryHash: result.entryHash,
      });
    } catch (err: any) {
      console.error('[anchor] Error:', err.message);
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/proof/:id', async (req, res) => {
    try {
      const proof = await chain.proof(req.params.id as string);
      if (!proof) return res.status(404).json({ error: 'Entry not found' });
      return res.json(proof);
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/verify/:id', async (req, res) => {
    if (!UUID.test(req.params.id as string)) return res.status(404).json({ error: 'Entry not found' });
    try {
      const result = await chain.verifyEntry(req.params.id as string);
      if (!result) return res.status(404).json({ error: 'Entry not found' });
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // The newest entry anchored for a resource.
  router.get('/entry', async (req, res) => {
    const resourceType = String(req.query['resourceType'] ?? '');
    const resourceId = String(req.query['resourceId'] ?? '');
    if (!resourceType || !resourceId) return res.status(400).json({ error: 'resourceType and resourceId are required' });
    try {
      const found = await pool.query(
        'SELECT seq, id, payload_hash, entry_hash FROM ledger_entry WHERE resource_type = $1 AND resource_id = $2 ORDER BY seq DESC LIMIT 1',
        [resourceType, resourceId]
      );
      const row = found.rows[0];
      if (!row) return res.status(404).json({ error: 'Entry not found' });
      return res.json({ seq: Number(row.seq), id: row.id, payloadHash: row.payload_hash, entryHash: row.entry_hash });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // Every batch of one type, oldest first, so a verifier need not trust the caller's own records. `after` asks for the next 10000.
  router.get('/batches', async (req, res) => {
    const type = String(req.query['type'] ?? '');
    if (!VALID_TYPES.has(type)) return res.status(400).json({ error: 'A known type is required' });
    const after = Number(req.query['after'] ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) return res.status(400).json({ error: 'after must be an entry number' });
    try {
      const found = await pool.query(
        'SELECT seq, resource_id, payload_hash FROM ledger_entry WHERE type = $1 AND seq > $2 ORDER BY seq ASC LIMIT 10000',
        [type, after]
      );
      return res.json({
        entries: found.rows.map((row) => ({ seq: Number(row.seq), resourceId: row.resource_id, payloadHash: row.payload_hash })),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/verify-chain', async (req, res) => {
    const fromSeq = parseInt(String(req.query['fromSeq'] ?? '1'), 10);
    const toSeq = parseInt(String(req.query['toSeq'] ?? fromSeq + 999), 10);
    if (isNaN(fromSeq) || isNaN(toSeq) || toSeq < fromSeq) {
      return res.status(400).json({ error: 'fromSeq and toSeq must be valid integers with toSeq >= fromSeq' });
    }
    if (toSeq - fromSeq > 10000) {
      return res.status(400).json({ error: 'Range too large. Max 10000 entries per request.' });
    }
    try {
      const result = await chain.verifyChain(fromSeq, toSeq);
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/tx-history', async (req, res) => {
    const limit = Math.min(parseInt(String(req.query['limit'] ?? '50'), 10), 100);
    const page = Math.max(parseInt(String(req.query['page'] ?? '1'), 10), 1);
    const offset = (page - 1) * limit;
    try {
      const result = await pool.query(
        'SELECT seq, id, type, resource_type, resource_id, version, payload_hash, prev_hash, entry_hash, signature, signer_key_id, created_at FROM ledger_entry ORDER BY seq DESC LIMIT $1 OFFSET $2',
        [limit, offset]
      );
      const countResult = await pool.query('SELECT COUNT(*) FROM ledger_entry');
      return res.json({
        transactions: result.rows,
        total: parseInt(countResult.rows[0].count, 10),
        page, limit,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/checkpoint', async (req, res) => {
    const { fromSeq, toSeq } = req.body as { fromSeq: number; toSeq: number };
    if (!fromSeq || !toSeq || toSeq < fromSeq) {
      return res.status(400).json({ error: 'fromSeq and toSeq required, toSeq >= fromSeq' });
    }
    if (toSeq - fromSeq > 10000) {
      return res.status(400).json({ error: 'Checkpoint range too large (max 10000)' });
    }
    try {
      const { buildCheckpoint } = await import('../chain.js');
      const cp = await buildCheckpoint(pool, fromSeq, toSeq);
      return res.status(201).json(cp);
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  return router;
}
