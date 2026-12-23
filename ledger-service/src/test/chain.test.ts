// Ledger chain tests — offline unit tests using an in-memory fake Pool.
import { describe, it, expect, beforeAll } from 'bun:test';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

import { PostgresChainProvider, sha256hex, canonicalJson, configureSigner } from '../chain.js';
import type { Pool } from 'pg';

// Signing key for the tests, handed to the signer explicitly (no environment variables).
const tmpKeyFile = path.join(os.tmpdir(), 'chain-test-' + crypto.randomBytes(4).toString('hex') + '.key');
const seed = crypto.randomBytes(32).toString('hex');
fs.writeFileSync(tmpKeyFile, seed, { mode: 0o600 });
configureSigner({ keyFile: tmpKeyFile, keyId: 'test-v1' });

// ── Minimal in-memory fake Pool ─────────────────────────────────────────────
function buildFakePool(entries: any[] = []): Pool {
  let seqCounter = entries.length;

  const queryFn = async (sql: string, params?: any[]): Promise<{ rows: any[]; rowCount: number }> => {
    const s = sql.trim().replace(/\s+/g, ' ');
    if (s.includes('pg_advisory_xact_lock') || s === 'BEGIN' || s === 'COMMIT' || s === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    // Entry before a sequence number (chain linkage)
    if (s.includes('WHERE seq < $1')) {
      const [seq] = params ?? [];
      const before = entries.filter(e => e.seq < Number(seq)).sort((a, b) => b.seq - a.seq);
      return { rows: before.slice(0, 1).map(e => ({ entry_hash: e.entry_hash })), rowCount: before.length };
    }
    // Head (latest entry_hash)
    if (s.includes('ORDER BY seq DESC LIMIT 1') && s.includes('entry_hash')) {
      const sorted = [...entries].sort((a, b) => b.seq - a.seq);
      return { rows: sorted.length > 0 ? [{ entry_hash: sorted[0].entry_hash }] : [], rowCount: sorted.length };
    }
    // Conflict check
    if (s.includes('SELECT seq, payload_hash FROM ledger_entry')) {
      const [rt, rid, ver] = params ?? [];
      const found = entries.filter(e => e.resource_type === rt && e.resource_id === rid && e.version === ver);
      return { rows: found.map(e => ({ seq: e.seq, payload_hash: e.payload_hash })), rowCount: found.length };
    }
    // Full row by seq
    if (s.includes('SELECT * FROM ledger_entry WHERE seq = ')) {
      const [seq] = params ?? [];
      return { rows: entries.filter(e => e.seq === seq), rowCount: 1 };
    }
    // INSERT
    if (s.startsWith('INSERT INTO ledger_entry')) {
      seqCounter++;
      const [type, resourceType, resourceId, version, payloadHash, prevHash, entryHash, signature, signerKeyId] = params ?? [];
      const row = {
        seq: seqCounter, id: 'id-' + seqCounter, type, resource_type: resourceType,
        resource_id: resourceId, version, payload_hash: payloadHash,
        prev_hash: prevHash, entry_hash: entryHash, signature, signer_key_id: signerKeyId,
        created_at: new Date()
      };
      entries.push(row);
      return { rows: [{ seq: row.seq, id: row.id }], rowCount: 1 };
    }
    // Range for verifyChain
    if (s.includes('WHERE seq BETWEEN')) {
      const [from, to] = params ?? [];
      const found = entries.filter(e => e.seq >= from && e.seq <= to).sort((a, b) => a.seq - b.seq);
      return { rows: found, rowCount: found.length };
    }
    if (s.includes('SELECT * FROM ledger_entry WHERE id = ')) {
      const [id] = params ?? [];
      return { rows: entries.filter(e => e.id === id), rowCount: 1 };
    }
    // Checkpoint lookup (proof)
    if (s.includes('FROM ledger_checkpoint')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  };

  return {
    query: queryFn,
    connect: async () => ({ query: queryFn, release: () => {} }),
  } as unknown as Pool;
}

describe('PostgresChainProvider', () => {
  it('anchors a new entry and returns seq=1 with a valid entryHash', async () => {
    const pool = buildFakePool();
    const provider = new PostgresChainProvider(pool);
    const result = await provider.anchor({
      type: 'EVIDENCE_HASH',
      resourceType: 'EvidenceFile',
      resourceId: 'ev-001',
      payloadHash: sha256hex('test-content'),
    });
    expect(result.status).toBe('anchored');
    expect(result.seq).toBe(1);
    expect(result.entryHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('sequential anchors maintain a linear chain', async () => {
    const pool = buildFakePool();
    const provider = new PostgresChainProvider(pool);
    const r1 = await provider.anchor({
      type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: 'ev-001', payloadHash: sha256hex('file1')
    });
    const r2 = await provider.anchor({
      type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: 'ev-002', payloadHash: sha256hex('file2')
    });
    expect(r1.status).toBe('anchored');
    expect(r2.status).toBe('anchored');
    expect(r2.seq).toBe(2);

    const check = await provider.verifyChain(1, 2);
    expect(check.intact).toBe(true);
    expect(check.checkedCount).toBe(2);
  });

  it('returns tamper status when same resource/version re-anchored with different hash', async () => {
    const pool = buildFakePool();
    const provider = new PostgresChainProvider(pool);
    await provider.anchor({
      type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: 'ev-001', payloadHash: sha256hex('original')
    });
    const result = await provider.anchor({
      type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: 'ev-001', payloadHash: sha256hex('tampered')
    });
    expect(result.status).toBe('tamper');
    expect(result.existingSeq).toBe(1);
  });

  it('returns duplicate status when re-anchoring the same hash', async () => {
    const pool = buildFakePool();
    const provider = new PostgresChainProvider(pool);
    const hash = sha256hex('original');
    await provider.anchor({ type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: 'ev-001', payloadHash: hash });
    const result = await provider.anchor({ type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: 'ev-001', payloadHash: hash });
    expect(result.status).toBe('duplicate');
  });

  it('verifyChain rejects when an entry has a mutated payloadHash', async () => {
    const entries: any[] = [];
    const pool = buildFakePool(entries);
    const provider = new PostgresChainProvider(pool);
    await provider.anchor({
      type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: 'ev-999', payloadHash: sha256hex('original')
    });
    // Tamper the stored payload_hash directly
    entries[0].payload_hash = sha256hex('different-content');

    const check = await provider.verifyChain(1, 1);
    expect(check.intact).toBe(false);
    expect(check.badSeq).toBe(1);
  });

  async function three() {
    const entries: any[] = [];
    const provider = new PostgresChainProvider(buildFakePool(entries));
    for (const n of [1, 2, 3]) {
      await provider.anchor({ type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: `ev-${n}`, payloadHash: sha256hex(`f${n}`) });
    }
    return { entries, provider };
  }

  it('detects a deleted entry', async () => {
    const { entries, provider } = await three();
    entries.splice(1, 1);
    expect(await provider.verifyChain(1, 3)).toMatchObject({ intact: false, badSeq: 3 });
    expect(await provider.verifyEntry('id-3')).toMatchObject({ valid: false, checks: { hash: true, link: false, signature: true } });
  });

  it('detects a rewritten entry whose hash was recomputed, by its signature', async () => {
    const { entries, provider } = await three();
    const row = entries[2];
    row.payload_hash = sha256hex('forged');
    const fields = { type: row.type, resourceType: row.resource_type, resourceId: row.resource_id, version: row.version, payloadHash: row.payload_hash, prevHash: row.prev_hash };
    row.entry_hash = sha256hex(canonicalJson(fields) + row.prev_hash);
    expect(await provider.verifyChain(1, 3)).toMatchObject({ intact: false, badSeq: 3 });
    expect(await provider.verifyEntry('id-3')).toMatchObject({ valid: false, checks: { hash: true, link: true, signature: false } });
  });

  it('accepts an untouched entry, and a range that starts in the middle of the chain', async () => {
    const { provider } = await three();
    expect(await provider.verifyEntry('id-2')).toMatchObject({ valid: true, checks: { hash: true, link: true, signature: true } });
    expect(await provider.verifyChain(2, 3)).toMatchObject({ intact: true, checkedCount: 2 });
    expect(await provider.verifyEntry('id-9')).toBeNull();
  });

  it('canonicalJson produces stable output regardless of key insertion order', () => {
    const a = canonicalJson({ z: 3, a: 1, m: 2 } as Record<string, unknown>);
    const b = canonicalJson({ m: 2, z: 3, a: 1 } as Record<string, unknown>);
    expect(a).toBe(b);
    expect(a).toBe(JSON.stringify({ a: 1, m: 2, z: 3 }));
  });
});