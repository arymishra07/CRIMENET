/**
 * towerDump — numbers present at one or more towers within a time window.
 *
 * ⚠️  LEGAL: requires an active TOWER_DUMP warrant for the case.
 * ⚠️  HONESTY: tower location is a COVERAGE AREA (sector wedge), NOT a point.
 *
 * Returns numbers present, how many towers they were seen at (intersection),
 * and how many times they appeared (repeated presence).
 */
import { cdrQuery } from './cdr.db.js';
import { SUBJECT_JOINS, SUBJECT_NUMBER } from './subject.js';
import type { CdrPage } from './cdr.db.js';
import type { TowerDumpRow } from './cdr.schemas.js';

const LOCATION_NOTE = 'COVERAGE AREA (INFERENCE) — tower sector wedge, not a GPS point location';

export async function towerDump(
  caseId: string,
  towerIds: string[],          // cellId values (or "cellId:lac" pairs)
  window: { start: Date; end: Date },
): Promise<CdrPage<TowerDumpRow>> {
  if (towerIds.length === 0) {
    return { rows: [], truncated: false };
  }

  // Parse towerIds: accept "cellId" or "cellId:lac"
  const towerConditions: string[] = [];
  const params: unknown[] = [caseId, window.start, window.end];

  for (const tid of towerIds) {
    const [cellId, lac] = tid.split(':');
    if (lac) {
      params.push(cellId, lac);
      const c1 = params.length - 1;
      const c2 = params.length;
      towerConditions.push(`(cr."firstCellId" = $${c1} AND cr."lac" = $${c2})`);
    } else {
      params.push(cellId);
      towerConditions.push(`cr."firstCellId" = $${params.length}`);
    }
  }

  const towerWhere = towerConditions.join(' OR ');

  // Only the subject of a record was at its cell; the other party's place is not recorded.
  const sql = `
    WITH matching_calls AS (
      SELECT
        ${SUBJECT_NUMBER}  AS number,
        cr."firstCellId"   AS tower_cell_id,
        cr."occurredAt"
      FROM call_record cr
      ${SUBJECT_JOINS}
      WHERE cr."caseId" = $1
        AND cr."occurredAt" >= $2
        AND cr."occurredAt" <= $3
        AND (${towerWhere})
    )
    SELECT
      number,
      COUNT(*)::int                        AS "presenceCount",
      MIN("occurredAt")                    AS "firstSeen",
      MAX("occurredAt")                    AS "lastSeen",
      array_agg(DISTINCT tower_cell_id)    AS "towerIds"
    FROM matching_calls
    WHERE number IS NOT NULL
    GROUP BY number
    ORDER BY "presenceCount" DESC
    LIMIT 10001
  `;

  const raw = await cdrQuery<{
    number: string;
    presenceCount: number;
    firstSeen: string;
    lastSeen: string;
    towerIds: string[];
  }>(sql, params);

  const rows: TowerDumpRow[] = raw.rows.map(r => ({
    ...r,
    locationNote: LOCATION_NOTE,
  }));

  return { rows, truncated: raw.truncated, message: raw.message };
}
