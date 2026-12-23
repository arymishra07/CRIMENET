/**
 * locationTrail — ordered cell-sector trail with dwell times and DBSCAN clustering.
 *
 * ⚠️  INFERENCE: cell towers give a COVERAGE AREA (sector wedge), never a GPS point.
 *     Night locations (22:00–06:00 IST) are flagged for investigators.
 *     All location output carries the INFERENCE label.
 *
 * DBSCAN parameters: epsilon = 0.5 km (approx), minPts = 1 (so isolated towers
 * still get their own cluster rather than being discarded as noise).
 */
import { cdrQuery, dateRangeClause } from './cdr.db.js';
import { SUBJECT_JOINS, SUBJECT_NUMBER, sourceJoin, sourceJson } from './subject.js';
import type { CdrPage } from './cdr.db.js';
import type { LocationTrailStep, RecordSource } from './cdr.schemas.js';
import { isIstNight } from '../utils/ist.js';

const LOCATION_NOTE = 'COVERAGE AREA (INFERENCE) — tower sector wedge, not a GPS point';

// Haversine distance in km between two lat/lng pairs
export function haversineKm(
  lat1: number, lng1: number,
  lat2: number, lng2: number,
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const DBSCAN_EPS_KM = 0.5;
const DBSCAN_MIN_PTS = 1;

interface TowerPoint {
  idx: number;
  lat: number;
  lng: number;
}

function dbscan(points: TowerPoint[]): Map<number, number> {
  const labels = new Map<number, number>(); // idx → clusterId (-1 = noise)
  let clusterId = 0;

  for (const p of points) {
    if (labels.has(p.idx)) continue;
    const neighbors = points.filter(
      q => q !== p && haversineKm(p.lat, p.lng, q.lat, q.lng) <= DBSCAN_EPS_KM,
    );
    if (neighbors.length < DBSCAN_MIN_PTS - 1) {
      labels.set(p.idx, -1); // noise (shouldn't happen with minPts=1)
      continue;
    }
    labels.set(p.idx, clusterId);
    const queue = [...neighbors];
    while (queue.length) {
      const q = queue.pop()!;
      if (!labels.has(q.idx)) {
        labels.set(q.idx, clusterId);
        const qNeighbors = points.filter(
          r => r !== q && haversineKm(q.lat, q.lng, r.lat, r.lng) <= DBSCAN_EPS_KM,
        );
        if (qNeighbors.length >= DBSCAN_MIN_PTS - 1) queue.push(...qNeighbors);
      }
    }
    clusterId++;
  }
  return labels;
}

interface RawStep {
  cellId: string | null;
  lac: string | null;
  lat: number | null;
  lng: number | null;
  azimuth: number | null;
  sector: number | null;
  address: string | null;
  source: RecordSource;
  occurredAt: string;
}

export async function locationTrail(
  caseId: string,
  target: string,
  range?: { start?: Date; end?: Date },
): Promise<CdrPage<LocationTrailStep>> {
  const { clause: rangeClause, args: rangeArgs } = dateRangeClause(
    'cr."occurredAt"', range?.start, range?.end, 3,
  );

  const sql = `
    SELECT
      cr."firstCellId"   AS "cellId",
      cr.lac,
      ct.lat,
      ct.lng,
      ct.azimuth,
      ct.sector,
      ct.address,
      ${sourceJson('cr')} AS source,
      cr."occurredAt"
    FROM call_record cr
    ${SUBJECT_JOINS}
    LEFT JOIN cell_tower ct
      ON ct."cellId" = cr."firstCellId" AND ct."lac" = cr."lac"
    ${sourceJoin('cr')}
    WHERE cr."caseId" = $1
      AND ${SUBJECT_NUMBER} = $2
      ${rangeClause}
    ORDER BY cr."occurredAt" ASC, cr.id
    LIMIT 10001
  `;

  const raw = await cdrQuery<RawStep>(sql, [caseId, target, ...rangeArgs]);
  if (raw.rows.length === 0) return { rows: [], truncated: false };

  // Build DBSCAN clusters over towers with known coordinates
  const towerPoints: TowerPoint[] = [];
  const towerIndexMap = new Map<string, number>(); // "lat,lng" → point idx
  for (const r of raw.rows) {
    if (r.lat != null && r.lng != null) {
      const key = `${r.lat},${r.lng}`;
      if (!towerIndexMap.has(key)) {
        towerIndexMap.set(key, towerPoints.length);
        towerPoints.push({ idx: towerPoints.length, lat: r.lat, lng: r.lng });
      }
    }
  }
  const clusterLabels = dbscan(towerPoints);

  // Build trail with dwell times
  const steps: LocationTrailStep[] = [];
  for (let i = 0; i < raw.rows.length; i++) {
    const r = raw.rows[i]!;
    const next = raw.rows[i + 1];
    const startTime = new Date(r.occurredAt);
    const endTime = next ? new Date(next.occurredAt) : startTime;
    const dwellMinutes = Math.round((endTime.getTime() - startTime.getTime()) / 60_000);

    let placeLabel = 'UNKNOWN';
    if (r.lat != null && r.lng != null) {
      const key = `${r.lat},${r.lng}`;
      const ptIdx = towerIndexMap.get(key);
      if (ptIdx !== undefined) {
        const cid = clusterLabels.get(ptIdx);
        placeLabel = cid !== undefined && cid >= 0 ? `PLACE_${cid}` : 'ISOLATED';
      }
    }

    steps.push({
      cellId:       r.cellId,
      lac:          r.lac,
      lat:          r.lat,
      lng:          r.lng,
      azimuth:      r.azimuth,
      sector:       r.sector,
      address:      r.address,
      source:       r.source,
      startTime:    r.occurredAt,
      dwellMinutes: Math.max(0, dwellMinutes),
      placeLabel,
      period:       isIstNight(startTime) ? 'NIGHT' : 'DAY',
      locationNote: LOCATION_NOTE,
    });
  }

  return { rows: steps, truncated: raw.truncated, message: raw.message };
}
