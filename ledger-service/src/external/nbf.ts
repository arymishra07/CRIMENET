// NBF / Vishvasya (National Blockchain Framework) adapter � STUB.
//
// The Ministry of Electronics and IT (MeitY) launched the National Blockchain
// Framework (NBF) in September 2024. The 'Vishvasya' blockchain-as-a-service
// stack runs on permissioned platforms hosted at NIC data centres in
// Bhubaneswar, Pune, and Hyderabad, with NBFLite available as a sandbox.
//
// Reference: https://nbf.meity.gov.in / https://vishvasya.meity.gov.in
//
// This stub ships the interface and configuration surface.
// Implementation requires:
//   1. NIC/MeitY onboarding and API credentials (NBF_API_KEY, NBF_ENDPOINT).
//   2. The Vishvasya SDK or REST API documentation (not yet publicly available
//      as of P10 implementation date).
//   3. Legal/procurement review for use in production law enforcement systems.
//
// Do NOT connect to NBFLite sandbox with real case data.
import type { ExternalAnchorResult } from './adapter.js';

export class NbfAdapter {
  constructor(endpoint: string | undefined, apiKey: string | undefined) {
    if (!endpoint || !apiKey) {
      throw new Error('NBF_ENDPOINT and NBF_API_KEY are required for NBF/Vishvasya external anchoring');
    }
    // Implementation pending Vishvasya SDK / REST API documentation.
    throw new Error(
      'NBF/Vishvasya adapter is not yet implemented. ' +
      'Requires onboarding with NIC/MeitY and Vishvasya API documentation. ' +
      'See ledger-service/src/external/nbf.ts for details.'
    );
  }

  async anchor(_root: string): Promise<ExternalAnchorResult> {
    throw new Error('NBF/Vishvasya adapter not implemented.');
  }
}
