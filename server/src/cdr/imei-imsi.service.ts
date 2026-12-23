/**
 * imeiImsiMap — detect SIM swaps and handset swaps for a target MSISDN.
 *
 * SIM swap:     one IMEI seen with multiple IMSIs/numbers over time.
 * Handset swap: one number seen with multiple IMEIs over time.
 *
 * Location-continuity score: ratio of consecutive records sharing the same
 * firstCellId — a proxy for "same place, different SIM". Range: 0–1.
 * This is an INFERENCE metric and is labelled as such in the response.
 */
import { cdrQuery } from './cdr.db.js';
import { SUBJECT_JOINS, SUBJECT_NUMBER } from './subject.js';
import type { CdrPage } from './cdr.db.js';
import type { ImeiImsiRow } from './cdr.schemas.js';

export async function imeiImsiMap(
  caseId: string,
  target: string,
): Promise<CdrPage<ImeiImsiRow>> {
  // SIM swaps: group by IMEI, count distinct (IMSI, number) combinations
  const simSwapSql = `
    WITH target_records AS (
      SELECT
        cr.imei,
        cr.imsi,
        ${SUBJECT_NUMBER} AS number,
        cr."occurredAt"
      FROM call_record cr
      ${SUBJECT_JOINS}
      WHERE cr."caseId" = $1
        AND ${SUBJECT_NUMBER} = $2
        AND cr.imei IS NOT NULL
    ),
    sim_swaps AS (
      SELECT
        imei,
        imsi,
        number,
        MIN("occurredAt") AS first_seen,
        MAX("occurredAt") AS last_seen
      FROM target_records
      GROUP BY imei, imsi, number
    ),
    imei_groups AS (
      SELECT imei, COUNT(DISTINCT COALESCE(imsi, number)) AS distinct_ids
      FROM sim_swaps
      GROUP BY imei
      HAVING COUNT(DISTINCT COALESCE(imsi, number)) > 1
    )
    SELECT
      'SIM_SWAP'            AS "swapType",
      s.imei,
      s.imsi,
      s.number,
      s.first_seen          AS "firstSeen",
      s.last_seen           AS "lastSeen",
      EXTRACT(DAY FROM s.last_seen - s.first_seen)::int AS "overlapDays"
    FROM sim_swaps s
    JOIN imei_groups g ON g.imei = s.imei
    ORDER BY s.imei, s.first_seen
    LIMIT 10001
  `;

  // Handset swaps: group by number, count distinct IMEIs
  const handsetSwapSql = `
    WITH target_records AS (
      SELECT
        cr.imei,
        ${SUBJECT_NUMBER} AS number,
        cr."occurredAt"
      FROM call_record cr
      ${SUBJECT_JOINS}
      WHERE cr."caseId" = $1
        AND ${SUBJECT_NUMBER} = $2
        AND cr.imei IS NOT NULL
    ),
    by_imei AS (
      SELECT
        imei,
        number,
        MIN("occurredAt") AS first_seen,
        MAX("occurredAt") AS last_seen
      FROM target_records
      GROUP BY imei, number
    ),
    multi_imei AS (
      SELECT number, COUNT(DISTINCT imei) AS imei_count
      FROM by_imei
      GROUP BY number
      HAVING COUNT(DISTINCT imei) > 1
    )
    SELECT
      'HANDSET_SWAP'        AS "swapType",
      b.imei,
      NULL::text            AS imsi,
      b.number,
      b.first_seen          AS "firstSeen",
      b.last_seen           AS "lastSeen",
      EXTRACT(DAY FROM b.last_seen - b.first_seen)::int AS "overlapDays"
    FROM by_imei b
    JOIN multi_imei m ON m.number = b.number
    ORDER BY b.number, b.first_seen
    LIMIT 10001
  `;

  const [simResult, handsetResult] = await Promise.all([
    cdrQuery<ImeiImsiRow>(simSwapSql, [caseId, target]),
    cdrQuery<ImeiImsiRow>(handsetSwapSql, [caseId, target]),
  ]);

  return {
    rows: [...simResult.rows, ...handsetResult.rows],
    truncated: simResult.truncated || handsetResult.truncated,
    message: simResult.truncated || handsetResult.truncated
      ? 'Results truncated. Narrow your query.'
      : undefined,
  };
}

/** Location-continuity score: ratio of consecutive records with same firstCellId. */
export async function locationContinuityScore(
  caseId: string,
  target: string,
): Promise<number> {
  const sql = `
    WITH ordered AS (
      SELECT
        cr."firstCellId",
        LAG(cr."firstCellId") OVER (ORDER BY cr."occurredAt") AS prev_cell
      FROM call_record cr
      ${SUBJECT_JOINS}
      WHERE cr."caseId" = $1
        AND ${SUBJECT_NUMBER} = $2
        AND cr."firstCellId" IS NOT NULL
    ),
    counts AS (
      SELECT
        COUNT(*) FILTER (WHERE "firstCellId" = prev_cell)::float AS same,
        COUNT(*) FILTER (WHERE prev_cell IS NOT NULL)::float AS total
      FROM ordered
    )
    SELECT CASE WHEN total = 0 THEN 0 ELSE same / total END AS score
    FROM counts
  `;
  const result = await cdrQuery<{ score: number }>(sql, [caseId, target]);
  return result.rows[0]?.score ?? 0;
}
