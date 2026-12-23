/**
 * X1 Blind Hit Service — builds L0 responses for cross-scope search results.
 *
 * L0 blind hits expose ONLY:
 *   - exists: true
 *   - originatingStationId + stationName
 *   - offenceCategory (from case)
 *   - yearRange (registration year)
 *   - A "Request access" action link
 *
 * No names, no numbers, no text from the evidence or case is included.
 * RESTRICTED cases are excluded unless BLIND_HIT_INCLUDE_RESTRICTED=true.
 */
import prisma from '../lib/db.js';
import { env } from '../env.js';

export interface BlindHit {
  evidenceFileId: string;
  exists: true;
  originatingStationId: string;
  originatingStationName: string;
  offenceCategory: string;
  yearRange: { from: number; to: number };
  requestAccessAction: string; // URL fragment
  dutyDeskContact: string | null;
}

/**
 * Build a blind hit from an evidenceFileId.
 * Returns null if the file belongs to a RESTRICTED case and config blocks it.
 */
export async function buildBlindHit(evidenceFileId: string): Promise<BlindHit | null> {
  const file = await prisma.evidenceFile.findUnique({
    where: { id: evidenceFileId },
    select: {
      id: true,
      case: {
        select: {
          id: true,
          classification: true,
          offenseType: true,
          firYear: true,
          registeredAt: true,
          policeStation: {
            select: { id: true, name: true, dutyOfficerContact: true },
          },
        },
      },
    },
  });

  if (!file) return null;

  const { case: c } = file;
  if (!c) return null;

  // Exclude RESTRICTED unless explicitly enabled
  if (c.classification === 'RESTRICTED' && !env.BLIND_HIT_INCLUDE_RESTRICTED) {
    return null;
  }

  return {
    evidenceFileId: file.id,
    exists: true,
    originatingStationId: c.policeStation.id,
    originatingStationName: c.policeStation.name,
    offenceCategory: c.offenseType,
    yearRange: {
      from: c.firYear,
      to: new Date(c.registeredAt).getFullYear(),
    },
    requestAccessAction: `/api/access-requests?targetEvidence=${file.id}`,
    dutyDeskContact: (c.policeStation as any).dutyOfficerContact ?? null,
  };
}

/**
 * Convert a list of evidence IDs to blind hits, filtering out RESTRICTED
 * and any that could not be resolved.
 */
export async function toBlindHits(evidenceFileIds: string[]): Promise<BlindHit[]> {
  const results = await Promise.all(evidenceFileIds.map(id => buildBlindHit(id)));
  return results.filter((h): h is BlindHit => h !== null);
}

/**
 * Validate that a blind hit response contains no forbidden fields.
 * Used in tests. Throws if PII leaks are detected.
 */
export function assertNoLeakedFields(hit: Record<string, unknown>): void {
  const forbidden = ['name', 'firNumber', 'narrative', 'phoneNumber', 'email',
    'aadharNumber', 'panNumber', 'address', 'originalFileName'];
  for (const f of forbidden) {
    if (f in hit) {
      throw new Error(`Blind hit leaked forbidden field: ${f}`);
    }
  }
}
