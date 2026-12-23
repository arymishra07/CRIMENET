import crypto from 'node:crypto';
import fs from 'node:fs';
import * as ed from '@noble/ed25519';
import type { Pool } from 'pg';
import { readSignerEnv } from './config.js';

type SignerConfig = { keyFile?: string; keyId: string };
let signerConfig: SignerConfig | null = null;

/** Called once at startup by index.ts with the validated settings. */
export function configureSigner(config: SignerConfig): void {
  signerConfig = config;
  _signingKey = null;
}

function getSignerConfig(): SignerConfig {
  if (!signerConfig) signerConfig = readSignerEnv();
  return signerConfig;
}

function loadSigningKey(): Uint8Array {
  const keyFile = getSignerConfig().keyFile;
  if (!keyFile) throw new Error('LEDGER_KEY_FILE is required');
  const raw = fs.readFileSync(keyFile, 'utf8').trim();
  if (raw.length !== 64) throw new Error('LEDGER_KEY_FILE must contain 64 hex chars (32 bytes)');
  return Buffer.from(raw, 'hex');
}

export function getSignerKeyId(): string {
  return getSignerConfig().keyId;
}
export let _signingKey: Uint8Array | null = null;

function getSigningKey(): Uint8Array {
  if (!_signingKey) _signingKey = loadSigningKey();
  return _signingKey;
}

export function canonicalJson(obj: Record<string, unknown>): string {
  const sorted = Object.keys(obj).sort().reduce((acc, k) => {
    (acc as any)[k] = obj[k];
    return acc;
  }, {} as Record<string, unknown>);
  return JSON.stringify(sorted);
}

export function sha256hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

async function signHex(entryHash: string): Promise<string> {
  const privKey = getSigningKey();
  const bytes = Buffer.from(entryHash, 'hex');
  const sig = await ed.signAsync(bytes, privKey);
  return Buffer.from(sig).toString('base64');
}

async function verifySignature(entryHash: string, signature: string, signerKeyId: string): Promise<boolean> {
  // A signature made with another key cannot be proved here, so it does not count.
  if (signerKeyId !== getSignerKeyId()) return false;
  try {
    const publicKey = await ed.getPublicKeyAsync(getSigningKey());
    return await ed.verifyAsync(Buffer.from(signature, 'base64'), Buffer.from(entryHash, 'hex'), publicKey);
  } catch {
    return false;
  }
}

export interface EntryChecks {
  /** The stored fields still produce the stored hash. */
  hash: boolean;
  /** It points at the entry that precedes it (fails when one was removed or reordered). */
  link: boolean;
  /** The ledger's key signed this hash (fails when a row was rewritten and re-hashed). */
  signature: boolean;
}

const GENESIS = '0'.repeat(64);

async function checkRow(row: any, expectedPrev: string): Promise<EntryChecks> {
  const fields: Record<string, unknown> = {
    type: row.type, resourceType: row.resource_type, resourceId: row.resource_id,
    version: row.version, payloadHash: row.payload_hash, prevHash: row.prev_hash,
  };
  return {
    hash: sha256hex(canonicalJson(fields) + row.prev_hash) === row.entry_hash,
    link: row.prev_hash === expectedPrev,
    signature: await verifySignature(row.entry_hash, row.signature, row.signer_key_id),
  };
}

function failure(checks: EntryChecks): string | undefined {
  if (!checks.hash) return 'the stored content no longer matches its hash';
  if (!checks.link) return 'it does not follow the entry before it';
  if (!checks.signature) return 'its signature does not verify';
  return undefined;
}

export interface LedgerEntry {
  seq: number;
  id: string;
  type: string;
  resourceType: string;
  resourceId: string | null;
  version: number;
  payloadHash: string;
  prevHash: string;
  entryHash: string;
  signature: string;
  signerKeyId: string;
  createdAt: Date;
}

export interface AnchorInput {
  type: string;
  resourceType: string;
  resourceId?: string | null;
  version?: number;
  payloadHash: string;
}

export interface AnchorResult {
  seq: number;
  id: string;
  entryHash: string;
  signature: string;
  status: 'anchored' | 'duplicate' | 'tamper';
  existingSeq?: number;
}

export interface ProofResult {
  entry: LedgerEntry;
  merkleProof: string[] | null;
  checkpointRoot: string | null;
}

const CHAIN_LOCK_KEY = 0x4c454447;

export class PostgresChainProvider {
  constructor(private readonly pool: Pool) {}

  async anchor(input: AnchorInput): Promise<AnchorResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [CHAIN_LOCK_KEY]);
      const version = input.version ?? 1;

      if (input.resourceId) {
        const existing = await client.query(
          'SELECT seq, payload_hash FROM ledger_entry WHERE resource_type = $1 AND resource_id = $2 AND version = $3 LIMIT 1',
          [input.resourceType, input.resourceId, version]
        );
        if (existing.rows.length > 0) {
          const row = existing.rows[0];
          if (row.payload_hash !== input.payloadHash) {
            await client.query('ROLLBACK');
            return { seq: row.seq, id: '', entryHash: '', signature: '', status: 'tamper', existingSeq: row.seq };
          }
          const fullRow = await client.query('SELECT * FROM ledger_entry WHERE seq = $1', [row.seq]);
          await client.query('ROLLBACK');
          const e = fullRow.rows[0];
          return { seq: e.seq, id: e.id, entryHash: e.entry_hash, signature: e.signature, status: 'duplicate', existingSeq: e.seq };
        }
      }

      const headResult = await client.query('SELECT entry_hash FROM ledger_entry ORDER BY seq DESC LIMIT 1');
      const prevHash = headResult.rows.length > 0 ? headResult.rows[0].entry_hash : '0'.repeat(64);

      const canonicalFields: Record<string, unknown> = {
        type: input.type,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        version,
        payloadHash: input.payloadHash,
        prevHash,
      };
      const canonical = canonicalJson(canonicalFields);
      const entryHash = sha256hex(canonical + prevHash);
      const signature = await signHex(entryHash);

      const result = await client.query(
        'INSERT INTO ledger_entry (type, resource_type, resource_id, version, payload_hash, prev_hash, entry_hash, signature, signer_key_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING seq, id',
        [input.type, input.resourceType, input.resourceId ?? null, version, input.payloadHash, prevHash, entryHash, signature, getSignerKeyId()]
      );

      await client.query('COMMIT');
      return { seq: result.rows[0].seq, id: result.rows[0].id, entryHash, signature, status: 'anchored' };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async verify(seq: number): Promise<{ valid: boolean; reason?: string }> {
    const result = await this.pool.query('SELECT * FROM ledger_entry WHERE seq = $1', [seq]);
    if (result.rows.length === 0) return { valid: false, reason: 'Entry not found' };
    const row = result.rows[0];
    const canonicalFields: Record<string, unknown> = {
      type: row.type, resourceType: row.resource_type, resourceId: row.resource_id,
      version: row.version, payloadHash: row.payload_hash, prevHash: row.prev_hash,
    };
    const canonical = canonicalJson(canonicalFields);
    const expected = sha256hex(canonical + row.prev_hash);
    if (expected !== row.entry_hash) return { valid: false, reason: 'entryHash mismatch at seq ' + seq };
    return { valid: true };
  }

  async proof(id: string): Promise<ProofResult | null> {
    const result = await this.pool.query('SELECT * FROM ledger_entry WHERE id = $1::uuid', [id]);
    if (result.rows.length === 0) return null;
    const row = result.rows[0];
    const entry = rowToEntry(row);
    const cpResult = await this.pool.query(
      'SELECT * FROM ledger_checkpoint WHERE from_seq <= $1 AND to_seq >= $1 ORDER BY created_at DESC LIMIT 1',
      [entry.seq]
    );
    if (cpResult.rows.length === 0) return { entry, merkleProof: null, checkpointRoot: null };
    const cp = cpResult.rows[0];
    const rangeResult = await this.pool.query(
      'SELECT entry_hash FROM ledger_entry WHERE seq BETWEEN $1 AND $2 ORDER BY seq ASC',
      [cp.from_seq, cp.to_seq]
    );
    const hashes = rangeResult.rows.map((r: any) => r.entry_hash as string);
    const { proof } = computeMerkleProof(hashes, entry.seq - cp.from_seq);
    return { entry, merkleProof: proof, checkpointRoot: cp.root };
  }

  async head(): Promise<string> {
    const result = await this.pool.query('SELECT entry_hash FROM ledger_entry ORDER BY seq DESC LIMIT 1');
    return result.rows.length > 0 ? result.rows[0].entry_hash : '0'.repeat(64);
  }

  private async hashBefore(seq: number | string): Promise<string> {
    const previous = await this.pool.query('SELECT entry_hash FROM ledger_entry WHERE seq < $1 ORDER BY seq DESC LIMIT 1', [seq]);
    return previous.rows[0]?.entry_hash ?? GENESIS;
  }

  /** Verifies one entry. `null` when there is no such entry. */
  async verifyEntry(id: string): Promise<{ valid: boolean; seq: number; checks: EntryChecks; reason?: string } | null> {
    const result = await this.pool.query('SELECT * FROM ledger_entry WHERE id = $1::uuid', [id]);
    const row = result.rows[0];
    if (!row) return null;
    const checks = await checkRow(row, await this.hashBefore(row.seq));
    const reason = failure(checks);
    return { valid: !reason, seq: Number(row.seq), checks, reason };
  }

  async verifyChain(fromSeq: number, toSeq: number): Promise<{ intact: boolean; checkedCount: number; badSeq?: number; reason?: string }> {
    const result = await this.pool.query(
      'SELECT * FROM ledger_entry WHERE seq BETWEEN $1 AND $2 ORDER BY seq ASC',
      [fromSeq, toSeq]
    );
    if (result.rows.length === 0) return { intact: true, checkedCount: 0 };
    let previous = await this.hashBefore(result.rows[0].seq);
    for (let i = 0; i < result.rows.length; i++) {
      const row = result.rows[i];
      const reason = failure(await checkRow(row, previous));
      if (reason) {
        return { intact: false, checkedCount: i, badSeq: Number(row.seq), reason: `Entry ${row.seq}: ${reason}` };
      }
      previous = row.entry_hash;
    }
    return { intact: true, checkedCount: result.rows.length };
  }
}

function rowToEntry(row: any): LedgerEntry {
  return {
    seq: row.seq, id: row.id, type: row.type, resourceType: row.resource_type,
    resourceId: row.resource_id, version: row.version, payloadHash: row.payload_hash,
    prevHash: row.prev_hash, entryHash: row.entry_hash, signature: row.signature,
    signerKeyId: row.signer_key_id, createdAt: row.created_at,
  };
}

export function computeMerkleRoot(hashes: string[]): string {
  if (hashes.length === 0) return '0'.repeat(64);
  let level = [...hashes];
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i]!;
      const right = level[i + 1] ?? left;
      next.push(sha256hex(left + right));
    }
    level = next;
  }
  return level[0]!;
}

export function computeMerkleProof(hashes: string[], index: number): { root: string; proof: string[] } {
  const root = computeMerkleRoot(hashes);
  const proof: string[] = [];
  let idx = index;
  let level = [...hashes];
  while (level.length > 1) {
    const sibling = idx % 2 === 0 ? (level[idx + 1] ?? level[idx]!) : level[idx - 1]!;
    proof.push(sibling);
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i]!;
      const right = level[i + 1] ?? left;
      next.push(sha256hex(left + right));
    }
    level = next;
    idx = Math.floor(idx / 2);
  }
  return { root, proof };
}

export async function buildCheckpoint(pool: Pool, fromSeq: number, toSeq: number): Promise<{ root: string; signature: string; checkpointId: string }> {
  const client = await pool.connect();
  try {
    const result = await client.query(
      'SELECT entry_hash FROM ledger_entry WHERE seq BETWEEN $1 AND $2 ORDER BY seq ASC',
      [fromSeq, toSeq]
    );
    const hashes = result.rows.map((r: any) => r.entry_hash as string);
    const root = computeMerkleRoot(hashes);
    const signature = await signHex(root);
    const cpResult = await client.query(
      'INSERT INTO ledger_checkpoint (from_seq, to_seq, root, signature, signer_key_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (from_seq, to_seq) DO UPDATE SET root = EXCLUDED.root RETURNING id',
      [fromSeq, toSeq, root, signature, getSignerKeyId()]
    );
    return { root, signature, checkpointId: cpResult.rows[0].id };
  } finally {
    client.release();
  }
}