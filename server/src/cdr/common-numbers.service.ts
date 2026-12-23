/**
 * commonNumbers — find numbers contacted by ≥ 2 of the supplied targets.
 *
 * SQL approach: join call_record to itself on counterparty, group by
 * counterparty and count distinct targets. All in one CTE, case-scoped.
 */
import { cdrQuery, dateRangeClause } from './cdr.db.js';
import type { CdrPage } from './cdr.db.js';
import type { CommonNumberRow } from './cdr.schemas.js';
import { SMS_COUNT } from './subject.js';

export async function commonNumbers(
  caseId: string,
  targets: string[],
  range?: { start?: Date; end?: Date },
): Promise<CdrPage<CommonNumberRow>> {
  // Build array literal for SQL ANY()
  const targetPlaceholders = targets.map((_, i) => `$${i + 2}`).join(', ');
  const paramIdx = targets.length + 2;

  const { clause: rangeClause, args: rangeArgs } = dateRangeClause(
    'cr."occurredAt"',
    range?.start,
    range?.end,
    paramIdx,
  );

  const sql = `
    WITH target_contacts AS (
      SELECT
        CASE
          WHEN caller.number = ANY(ARRAY[${targetPlaceholders}])
            THEN callee.number
          ELSE caller.number
        END                               AS counterparty,
        CASE
          WHEN caller.number = ANY(ARRAY[${targetPlaceholders}])
            THEN caller.number
          ELSE callee.number
        END                               AS target,
        cr."callType",
        cr."occurredAt"
      FROM call_record cr
      JOIN phone caller ON caller.id = cr."callerPhoneId"
      JOIN phone callee ON callee.id = cr."calleePhoneId"
      WHERE cr."caseId" = $1
        AND (
          caller.number = ANY(ARRAY[${targetPlaceholders}])
          OR callee.number = ANY(ARRAY[${targetPlaceholders}])
        )
        ${rangeClause}
    ),
    aggregated AS (
      SELECT
        counterparty,
        COUNT(DISTINCT target)             AS target_count,
        COUNT(*)                           AS total_calls,
        ${SMS_COUNT}                       AS sms_count,
        MIN("occurredAt")                  AS first_contact,
        MAX("occurredAt")                  AS last_contact
      FROM target_contacts
      GROUP BY counterparty
      HAVING COUNT(DISTINCT target) >= 2
    )
    SELECT
      counterparty        AS number,
      target_count::int   AS "targetCount",
      total_calls::int    AS "totalCalls",
      sms_count           AS "smsCount",
      first_contact       AS "firstContact",
      last_contact        AS "lastContact"
    FROM aggregated
    ORDER BY target_count DESC, total_calls DESC
    LIMIT ${10001}
  `;

  // The placeholders $2.. are reused through the query, so each target is bound once.
  const params: unknown[] = [caseId, ...targets, ...rangeArgs];
  return cdrQuery<CommonNumberRow>(sql, params);
}
