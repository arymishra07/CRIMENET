/**
 * roamingPeriods — detect periods where target is outside home circle.
 * Also includes SMS analysis (callType SMS_MO or SMS_MT).
 *
 * roamingCircle is set by the CDR importer when the call originates from
 * a different telecom circle (e.g., "MH" for Maharashtra vs. home "DL").
 * Abroad is detected when mcc ≠ 404 and ≠ 405 (Indian MCCs).
 */
import { cdrQuery, dateRangeClause } from './cdr.db.js';
import { SUBJECT_JOINS, SUBJECT_NUMBER } from './subject.js';
import type { CdrPage } from './cdr.db.js';
import type { RoamingPeriod } from './cdr.schemas.js';

export async function roamingPeriods(
  caseId: string,
  target: string,
  range?: { start?: Date; end?: Date },
): Promise<CdrPage<RoamingPeriod>> {
  const { clause: rangeClause, args: rangeArgs } = dateRangeClause(
    'cr."occurredAt"', range?.start, range?.end, 3,
  );

  const sql = `
    WITH roaming_calls AS (
      SELECT
        cr."roamingCircle" AS circle,
        cr."occurredAt",
        cr."callType"
      FROM call_record cr
      ${SUBJECT_JOINS}
      WHERE cr."caseId" = $1
        AND ${SUBJECT_NUMBER} = $2
        AND cr."roamingCircle" IS NOT NULL
        ${rangeClause}
    ),
    grouped AS (
      SELECT
        circle,
        MIN("occurredAt")                                     AS start_time,
        MAX("occurredAt")                                     AS end_time,
        COUNT(*) FILTER (WHERE "callType" NOT IN ('SMS_MO', 'SMS_MT'))::int AS call_count,
        COUNT(*) FILTER (WHERE "callType" IN ('SMS_MO', 'SMS_MT'))::int     AS sms_count
      FROM roaming_calls
      GROUP BY circle
    )
    SELECT
      circle,
      start_time  AS "startTime",
      end_time    AS "endTime",
      call_count  AS "callCount",
      sms_count   AS "smsCount"
    FROM grouped
    ORDER BY start_time ASC
    LIMIT 10001
  `;

  return cdrQuery<RoamingPeriod>(sql, [caseId, target, ...rangeArgs]);
}

export async function smsAnalysis(
  caseId: string,
  target: string,
  range?: { start?: Date; end?: Date },
): Promise<CdrPage<{
  counterparty: string;
  sentCount: number;
  receivedCount: number;
  firstSms: string;
  lastSms: string;
}>> {
  const { clause: rangeClause, args: rangeArgs } = dateRangeClause(
    'cr."occurredAt"', range?.start, range?.end, 3,
  );

  const sql = `
    SELECT
      CASE
        WHEN caller.number = $2 THEN callee.number
        ELSE caller.number
      END                                                          AS counterparty,
      COUNT(*) FILTER (WHERE caller.number = $2)::int             AS "sentCount",
      COUNT(*) FILTER (WHERE callee.number = $2)::int             AS "receivedCount",
      MIN(cr."occurredAt")                                        AS "firstSms",
      MAX(cr."occurredAt")                                        AS "lastSms"
    FROM call_record cr
    JOIN phone caller ON caller.id = cr."callerPhoneId"
    JOIN phone callee ON callee.id = cr."calleePhoneId"
    WHERE cr."caseId" = $1
      AND (caller.number = $2 OR callee.number = $2)
      AND cr."callType" IN ('SMS_MO', 'SMS_MT')
      ${rangeClause}
    GROUP BY counterparty
    ORDER BY COUNT(*) DESC
    LIMIT 10001
  `;

  return cdrQuery(sql, [caseId, target, ...rangeArgs]);
}
