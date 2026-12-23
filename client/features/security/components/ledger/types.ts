export type LedgerCategory = 'evidence' | 'checkpoint' | 'export' | 'warrant';
export type ObjectCategory = 'all' | LedgerCategory;

/** One row of the ledger, exactly as the ledger service stores it. */
export interface LedgerRow {
  seq: number;
  id: string;
  type: string;
  category: LedgerCategory;
  resourceType: string;
  resourceId: string | null;
  payloadHash: string;
  entryHash: string;
  createdAt: string;
}

export interface EntryCheck {
  valid: boolean;
  reason?: string;
}

/** The result of asking: an answer, or the fact that nothing could be checked. */
export type Verification = EntryCheck | 'checking' | 'unavailable';

export interface ChainCheck {
  intact: boolean;
  checkedCount: number;
  reason?: string;
  checkedAt: string;
}

export interface LedgerProof {
  entry: { prevHash: string; entryHash: string; signature: string; signerKeyId: string };
  merkleProof: string[] | null;
  checkpointRoot: string | null;
}
