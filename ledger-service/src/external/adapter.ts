// External anchoring adapters -- backed by LEDGER_EXTERNAL env var.
// Default is 'none' (Postgres-only, tamper-evident within DB trust boundary only).
//
// SECURITY NOTE: Postgres-only mode provides tamper-EVIDENCE inside the
// database trust boundary. A privileged DB admin can still alter data and
// recompute hashes. The external anchors (rfc3161, immudb, nbf) provide
// tamper-PROOF anchoring outside the DB trust boundary.
import type { LedgerSettings } from '../config.js';

export type ExternalAnchorResult =
  | { type: 'none' }
  | { type: 'rfc3161'; token: string; tsa: string; timestampedAt: string }
  | { type: 'immudb'; txId: string }
  | { type: 'nbf'; txRef: string };

export interface ExternalAnchorAdapter {
  anchor(root: string): Promise<ExternalAnchorResult>;
}

class NoneAdapter implements ExternalAnchorAdapter {
  async anchor(_root: string): Promise<ExternalAnchorResult> {
    return { type: 'none' };
  }
}

type ExternalSettings = Pick<LedgerSettings, 'external' | 'tsaUrl' | 'immudbHost' | 'nbfEndpoint' | 'nbfApiKey'>;

export function createExternalAdapter(settings: ExternalSettings): ExternalAnchorAdapter {
  const mode = settings.external;
  if (mode === 'rfc3161') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Rfc3161Adapter } = require('./rfc3161.js');
    return new Rfc3161Adapter(settings.tsaUrl);
  }
  if (mode === 'immudb') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ImmudbAdapter } = require('./immudb.js');
    return new ImmudbAdapter(settings.immudbHost);
  }
  if (mode === 'nbf') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NbfAdapter } = require('./nbf.js');
    return new NbfAdapter(settings.nbfEndpoint, settings.nbfApiKey);
  }
  return new NoneAdapter();
}
