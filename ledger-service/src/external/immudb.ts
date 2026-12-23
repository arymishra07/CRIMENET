// immudb adapter � STUB.
//
// LICENCE WARNING: immudb v1.9.2+ is under Business Source Licence (BSL 1.1),
// NOT Apache-2.0. Before enabling this adapter in production, obtain a legal
// review from your organisation's counsel. The BSL restricts production use
// in competing products.
//
// This file ships only the interface. Do NOT import immudb-node here until
// the licence review is complete. Set LEDGER_EXTERNAL=immudb only in approved
// environments.
//
// immudb-node GitHub: https://github.com/codenotary/immudb-node
import type { ExternalAnchorResult } from './adapter.js';

export class ImmudbAdapter {
  constructor(host: string | undefined) {
    if (!host) throw new Error('IMMUDB_HOST is required for immudb external anchoring');
    // INTENTIONALLY NOT IMPORTING immudb-node � licence pending review.
    throw new Error(
      'immudb adapter is DISABLED pending BSL licence review. ' +
      'See ledger-service/src/external/immudb.ts for details.'
    );
  }

  async anchor(_root: string): Promise<ExternalAnchorResult> {
    throw new Error('immudb adapter is not implemented � BSL licence review required.');
  }
}
