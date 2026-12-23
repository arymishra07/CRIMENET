import { anchorOnLedger } from '../ledger/ledger-client.service.js';
import { logger } from '../utils/logger.js';

/**
 * Where the ledger holds the manifest's fingerprint. Kept beside the manifest, as anchor.json: the
 * manifest cannot name an entry that is made from its own hash.
 */
export interface PackageAnchor {
  manifestHash: string;
  ledgerEntryId: string | null;
  ledgerSeq: number | null;
  entryHash: string | null;
}

/** A ledger that is down does not stop an export; the package then says it is not anchored. */
export async function anchorManifest(exportId: string, manifestHash: string): Promise<PackageAnchor> {
  const entry = await anchorOnLedger({
    type: 'EXPORT_MANIFEST',
    resourceType: 'CaseExport',
    resourceId: exportId,
    payloadHash: manifestHash,
  }).catch((err) => {
    logger.warn(err, '[case-export] ledger anchor failed');
    return null;
  });
  return {
    manifestHash,
    ledgerEntryId: entry?.id ?? null,
    // The ledger sends its 64-bit number as text.
    ledgerSeq: entry ? Number(entry.seq) : null,
    entryHash: entry?.entryHash ?? null,
  };
}
