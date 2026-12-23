/**
 * H3 indexing service.
 *
 * Converts raw WGS-84 lat/lng into H3 cell indexes at resolution 8 or 9.
 *
 * Resolution guidance (edge lengths):
 *   res 8  ≈ 461 m  — good for neighbourhood-level clustering
 *   res 9  ≈ 174 m  — good for street-level clustering
 *
 * The service also stamps Location.h3Index in Postgres so the zone-risk
 * recompute job can aggregate efficiently without re-computing indexes.
 */
import { latLngToCell } from 'h3-js';
import prisma from '../lib/db.js';

export const DEFAULT_H3_RESOLUTION = 9;

/**
 * Convert a lat/lng pair into an H3 cell index.
 * Pure function — no I/O.
 */
export function latLngToH3(
  lat: number,
  lng: number,
  resolution: number = DEFAULT_H3_RESOLUTION,
): string {
  return latLngToCell(lat, lng, resolution);
}

/**
 * Stamp h3Index on every Location row that doesn't have one yet.
 * Called by the scheduled zone-risk recompute job.
 * Returns the number of rows updated.
 */
export async function indexMissingLocations(
  resolution: number = DEFAULT_H3_RESOLUTION,
): Promise<number> {
  const rows = await prisma.location.findMany({
    where: { h3Index: null },
    select: { id: true, latitude: true, longitude: true },
  });

  if (rows.length === 0) return 0;

  let updated = 0;
  for (const row of rows) {
    const h3 = latLngToH3(row.latitude, row.longitude, resolution);
    await prisma.location.update({
      where: { id: row.id },
      data: { h3Index: h3 },
    });
    updated++;
  }

  return updated;
}

/**
 * Returns the H3 index for a Case by its lat/lng, or null if no coordinates.
 */
export function caseH3Index(
  lat: number | null,
  lng: number | null,
  resolution: number = DEFAULT_H3_RESOLUTION,
): string | null {
  if (lat == null || lng == null) return null;
  return latLngToH3(lat, lng, resolution);
}
