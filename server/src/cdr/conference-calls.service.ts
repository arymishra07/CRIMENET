/**
 * Two calls from one number to two different numbers that began within `overlapSeconds` of each
 * other. A record does not say that the lines were joined. What it can say is whether the second
 * call began before the first had ended, and that stands in `overlaps`.
 */
import { cdrQuery, dateRangeClause } from './cdr.db.js';
import type { CdrPage } from './cdr.db.js';
import type { ConferenceCallGroup } from './cdr.schemas.js';
import { sourceJoin, sourceJson } from './subject.js';

const CALLS_ONLY = (record: string) => `${record}."callType" NOT IN ('SMS_MO', 'SMS_MT', 'DATA')`;
const CALL = (record: string, number: string) =>
  `jsonb_build_object('number', ${number}, 'at', to_char(${record}."occurredAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'seconds', ${record}."durationSeconds", 'source', ${sourceJson(record)})`;

export async function conferenceCalls(
  caseId: string,
  overlapSeconds: number = 60,
  range?: { start?: Date; end?: Date },
  target?: string,
): Promise<CdrPage<ConferenceCallGroup>> {
  const { clause: rangeClause, args, nextIdx } = dateRangeClause('a."occurredAt"', range?.start, range?.end, 3);
  const params: unknown[] = [caseId, overlapSeconds, ...args];
  if (target) params.push(target);

  // `a` is the call that began first. Of two in the same second, the one with the smaller id.
  const sql = `
    SELECT
      caller.number                                    AS actor,
      a."occurredAt"                                   AS "anchorTime",
      ARRAY[callee_a.number, callee_b.number]          AS numbers,
      2                                                AS "callCount",
      jsonb_build_array(${CALL('a', 'callee_a.number')}, ${CALL('b', 'callee_b.number')}) AS calls,
      a."occurredAt" + make_interval(secs => a."durationSeconds") > b."occurredAt"        AS overlaps
    FROM call_record a
    JOIN call_record b
      ON a."caseId" = b."caseId"
      AND a."callerPhoneId" = b."callerPhoneId"
      AND (a."occurredAt", a.id) < (b."occurredAt", b.id)
      AND b."occurredAt" <= a."occurredAt" + make_interval(secs => $2::int)
      AND a."calleePhoneId" <> b."calleePhoneId"
    JOIN phone caller   ON caller.id  = a."callerPhoneId"
    JOIN phone callee_a ON callee_a.id = a."calleePhoneId"
    JOIN phone callee_b ON callee_b.id = b."calleePhoneId"
    ${sourceJoin('a')}
    ${sourceJoin('b')}
    WHERE a."caseId" = $1 AND ${CALLS_ONLY('a')} AND ${CALLS_ONLY('b')}
      ${rangeClause}
      ${target ? `AND caller.number = $${nextIdx}` : ''}
    ORDER BY a."occurredAt" DESC, a.id
    LIMIT 10001
  `;

  return cdrQuery<ConferenceCallGroup>(sql, params);
}
