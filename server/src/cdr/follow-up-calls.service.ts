/**
 * followUpCalls — detect chains: A calls B, then B calls C within N minutes.
 *
 * This is a standard investigative pattern for relay/cut-out communication.
 */
import { cdrQuery } from './cdr.db.js';
import type { CdrPage } from './cdr.db.js';
import type { FollowUpChain } from './cdr.schemas.js';
import { sourceJoin, sourceJson } from './subject.js';

export async function followUpCalls(
  caseId: string,
  a: string,
  b: string,
  windowMinutes: number = 60,
): Promise<CdrPage<FollowUpChain>> {
  const windowSeconds = windowMinutes * 60;

  const sql = `
    WITH ab_calls AS (
      -- A calls B
      SELECT
        caller_a.number    AS a,
        callee_b.number    AS b,
        ab."occurredAt"    AS ab_time,
        ${sourceJson('ab')} AS ab_source
      FROM call_record ab
      ${sourceJoin('ab')}
      JOIN phone caller_a ON caller_a.id = ab."callerPhoneId"
      JOIN phone callee_b ON callee_b.id = ab."calleePhoneId"
      WHERE ab."caseId" = $1
        AND caller_a.number = $2
        AND callee_b.number = $3
    ),
    bc_calls AS (
      -- B calls any C (≠ A) within window after A→B
      SELECT
        caller_b.number    AS b,
        callee_c.number    AS c,
        bc."occurredAt"    AS bc_time,
        ${sourceJson('bc')} AS bc_source
      FROM call_record bc
      ${sourceJoin('bc')}
      JOIN phone caller_b ON caller_b.id = bc."callerPhoneId"
      JOIN phone callee_c ON callee_c.id = bc."calleePhoneId"
      WHERE bc."caseId" = $1
        AND caller_b.number = $3
        AND callee_c.number <> $2
    )
    SELECT
      ab.a,
      ab.b,
      bc.c,
      ab.ab_time   AS "abCallAt",
      bc.bc_time   AS "bcCallAt",
      ROUND(
        EXTRACT(EPOCH FROM (bc.bc_time - ab.ab_time)) / 60, 2
      )::float     AS "gapMinutes",
      ab.ab_source AS "abSource",
      bc.bc_source AS "bcSource"
    FROM ab_calls ab
    JOIN bc_calls bc
      ON bc.b = ab.b
      AND bc.bc_time > ab.ab_time
      AND EXTRACT(EPOCH FROM (bc.bc_time - ab.ab_time)) <= $4
    ORDER BY ab.ab_time ASC
    LIMIT 10001
  `;

  return cdrQuery<FollowUpChain>(sql, [caseId, a, b, windowSeconds]);
}
