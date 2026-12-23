/**
 * topContacts — frequency, total duration, and night-call ratio for a target.
 *
 * Night hours: 22:00 to 06:00 in India.
 */
import { cdrQuery, dateRangeClause } from './cdr.db.js';
import type { CdrPage } from './cdr.db.js';
import type { RecordSource, TopContactRow } from './cdr.schemas.js';
import { SMS_COUNT, sourceJoin, sourceJson } from './subject.js';
import { istSql } from '../utils/ist.js';

const HOUR = `EXTRACT(HOUR FROM ${istSql('cr."occurredAt"')})`;
const NIGHT_SQL = `(${HOUR} >= 22 OR ${HOUR} < 6)`;

export async function topContacts(
  caseId: string,
  target: string,
  range?: { start?: Date; end?: Date },
): Promise<CdrPage<TopContactRow>> {
  const { clause: rangeClause, args: rangeArgs } = dateRangeClause(
    'cr."occurredAt"', range?.start, range?.end, 3,
  );

  const sql = `
    WITH pairs AS (
      SELECT
        CASE
          WHEN caller.number = $2 THEN callee.number
          ELSE caller.number
        END                               AS counterparty,
        caller.number = $2                AS made,
        COALESCE(cr."durationSeconds", 0) AS dur,
        cr."callType",
        cr."occurredAt",
        CASE WHEN ${NIGHT_SQL} THEN 1 ELSE 0 END AS is_night
      FROM call_record cr
      JOIN phone caller ON caller.id = cr."callerPhoneId"
      JOIN phone callee ON callee.id = cr."calleePhoneId"
      WHERE cr."caseId" = $1
        AND (caller.number = $2 OR callee.number = $2)
        ${rangeClause}
    )
    SELECT
      counterparty,
      COUNT(*)::int                           AS "callCount",
      ${SMS_COUNT}                            AS "smsCount",
      COUNT(*) FILTER (WHERE made AND "callType" NOT IN ('SMS_MO', 'SMS_MT'))::int     AS "callsMade",
      COUNT(*) FILTER (WHERE NOT made AND "callType" NOT IN ('SMS_MO', 'SMS_MT'))::int AS "callsReceived",
      SUM(dur)::int                           AS "totalDurationS",
      ROUND(
        CASE WHEN COUNT(*) = 0 THEN 0
             ELSE SUM(is_night)::numeric / COUNT(*) END, 4
      )::float                                AS "nightCallRatio",
      MIN("occurredAt")                       AS "firstCall",
      MAX("occurredAt")                       AS "lastCall"
    FROM pairs
    GROUP BY counterparty
    ORDER BY "callCount" DESC, counterparty
    LIMIT 10001
  `;

  return cdrQuery<TopContactRow>(sql, [caseId, target, ...rangeArgs]);
}

export async function firstLastContact(
  caseId: string,
  target: string,
  counterparty: string,
): Promise<CdrPage<{ firstCall: string; lastCall: string; callCount: number; firstSource: RecordSource; lastSource: RecordSource }>> {
  const sql = `
    SELECT
      MIN(cr."occurredAt") AS "firstCall",
      MAX(cr."occurredAt") AS "lastCall",
      COUNT(*)::int        AS "callCount",
      (ARRAY_AGG(${sourceJson('cr')} ORDER BY cr."occurredAt", cr.id))[1]           AS "firstSource",
      (ARRAY_AGG(${sourceJson('cr')} ORDER BY cr."occurredAt" DESC, cr.id DESC))[1] AS "lastSource"
    FROM call_record cr
    ${sourceJoin('cr')}
    JOIN phone caller ON caller.id = cr."callerPhoneId"
    JOIN phone callee ON callee.id = cr."calleePhoneId"
    WHERE cr."caseId" = $1
      AND (
        (caller.number = $2 AND callee.number = $3)
        OR (caller.number = $3 AND callee.number = $2)
      )
  `;
  return cdrQuery(sql, [caseId, target, counterparty]);
}
