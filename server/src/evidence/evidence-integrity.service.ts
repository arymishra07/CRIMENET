/**
 * Integrity check of one evidence file: the stored bytes are hashed again and compared with the
 * hashes recorded at intake and with the fingerprint held by the ledger. A comparison that could
 * not be made is reported as such and never counts as verified.
 */
import { createHash } from 'node:crypto';
import { noteCompared, whereItLies } from './copies/places.js';
import { downloadStream } from '../storage/object-store.js';
import { hashStoredFile } from '../direct-access/store-reader.js';
import { ledgerRead } from '../ledger/ledger-read.js';
import { logger } from '../utils/logger.js';

export interface EvidenceFingerprintRecord {
  id: string;
  storageKey: string;
  sizeBytes: bigint;
  sha256Hash: string;
  sha512Hash: string;
  ledgerTxId: string | null;
  artifacts?: Array<{ id: string; kind: string; storageKey: string; sha256: string }>;
}

export type StoredCheck = 'MATCH' | 'MISMATCH' | 'MISSING' | 'NOT_CHECKED';
export type LedgerCheck = 'MATCH' | 'MISMATCH' | 'NOT_ANCHORED' | 'MISSING' | 'NOT_CHECKED';

export interface IntegrityResult {
  /**
   * Kept for programs that already read it: the stored bytes are unchanged and the ledger does not
   * contradict them. It is also true for a file the ledger never held. Use the two fields below.
   */
  verified: boolean;
  /** The stored bytes match the fingerprint taken at receipt. */
  storedIntact: boolean;
  /** The ledger itself confirmed that fingerprint, just now. */
  ledgerVerified: boolean;
  stored: StoredCheck;
  ledger: LedgerCheck;
  originalHash: string;
  computedSha256: string | null;
  computedSha512: string | null;
  /** Copies made from the original, each checked against its own fingerprint. They never change the answer above. */
  copies: Array<{ id: string; kind: string; stored: StoredCheck }>;
}

type Computed = { sha256: string; sha512: string };

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

async function hashStored(file: { id: string; storageKey: string; sha256Hash: string; sha512Hash: string | null }): Promise<{ stored: StoredCheck; computed: Computed | null }> {
  const sha256 = createHash('sha256');
  const sha512 = createHash('sha512');
  try {
    for await (const chunk of await downloadStream(file.storageKey)) {
      const bytes = Buffer.from(chunk as Uint8Array);
      sha256.update(bytes);
      sha512.update(bytes);
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'NoSuchKey') return { stored: 'MISSING', computed: null };
    // The bytes no longer fit the checksum that the store kept from the upload, so they were changed on its disk.
    const present = err instanceof Error && err.message.startsWith('Checksum mismatch') ? await hashStoredFile(file.storageKey) : null;
    if (present?.state === 'READ') return { stored: 'MISMATCH', computed: { sha256: present.sha256, sha512: present.sha512 } };
    logger.warn({ err, evidenceFileId: file.id }, 'stored evidence could not be read for verification');
    return { stored: 'NOT_CHECKED', computed: null };
  }
  const computed = { sha256: sha256.digest('hex'), sha512: sha512.digest('hex') };
  const matches = same(computed.sha256, file.sha256Hash) && (file.sha512Hash === null || same(computed.sha512, file.sha512Hash));
  return { stored: matches ? 'MATCH' : 'MISMATCH', computed };
}

async function checkLedger(file: EvidenceFingerprintRecord, computed: Computed | null): Promise<LedgerCheck> {
  const query = new URLSearchParams({ resourceType: 'EvidenceFile', resourceId: file.id });
  let entry: { payloadHash: string } | null;
  try {
    entry = await ledgerRead<{ payloadHash: string }>(`/anchor/entry?${query}`);
  } catch (err) {
    logger.warn({ err, evidenceFileId: file.id }, 'ledger could not be checked for this evidence');
    return 'NOT_CHECKED';
  }
  if (!entry) return file.ledgerTxId ? 'MISSING' : 'NOT_ANCHORED';
  const agrees = same(entry.payloadHash, file.sha256Hash) && (!computed || same(entry.payloadHash, computed.sha256));
  return agrees ? 'MATCH' : 'MISMATCH';
}

export async function checkIntegrity(file: EvidenceFingerprintRecord): Promise<IntegrityResult> {
  // Until its original was made after a clean scan, the file is still where it came in.
  const { storageKey, answer: { stored, computed } } = await whereItLies(file, (key) => hashStored({ ...file, storageKey: key }), (answer) => answer.stored === 'MISSING');
  if (stored !== 'NOT_CHECKED') await noteCompared(file, storageKey, stored === 'MATCH');
  const ledger = await checkLedger(file, computed);
  const copies: IntegrityResult['copies'] = [];
  for (const copy of file.artifacts ?? []) {
    const check = await hashStored({ id: copy.id, storageKey: copy.storageKey, sha256Hash: copy.sha256, sha512Hash: null });
    copies.push({ id: copy.id, kind: copy.kind, stored: check.stored });
  }
  return {
    // A file that was never anchored can still match its recorded hashes; `ledger` says which it was.
    verified: stored === 'MATCH' && (ledger === 'MATCH' || ledger === 'NOT_ANCHORED'),
    storedIntact: stored === 'MATCH',
    ledgerVerified: ledger === 'MATCH',
    stored,
    ledger,
    originalHash: file.sha256Hash,
    computedSha256: computed?.sha256 ?? null,
    computedSha512: computed?.sha512 ?? null,
    copies,
  };
}
