/**
 * Call bursts from one number: the database returns the call times, `groupBursts` cuts them
 * into stretches that do not overlap and counts the calls in each.
 */
import { cdrQuery, dateRangeClause } from './cdr.db.js';
import type { CdrPage } from './cdr.db.js';
import type { BurstWindow } from './cdr.schemas.js';
import { groupBursts } from './bursts.js';

export async function burstDetection(
  caseId: string,
  target: string,
  windowMinutes: number = 60,
  threshold: number = 10,
  range?: { start?: Date; end?: Date },
): Promise<CdrPage<BurstWindow>> {
  const { clause: rangeClause, args: rangeArgs } = dateRangeClause(
    'cr."occurredAt"', range?.start, range?.end, 3,
  );

  const sql = `
    SELECT cr."occurredAt" AS ts
    FROM call_record cr
    JOIN phone ph ON ph.id = cr."callerPhoneId"
    WHERE cr."caseId" = $1
      AND ph.number = $2
      ${rangeClause}
    ORDER BY cr."occurredAt" ASC
    LIMIT 10001
  `;

  const calls = await cdrQuery<{ ts: Date }>(sql, [caseId, target, ...rangeArgs]);
  const rows = groupBursts(calls.rows.map((c) => c.ts), windowMinutes * 60_000, threshold).map((burst) => ({
    windowStart: burst.windowStart.toISOString(),
    windowEnd: burst.windowEnd.toISOString(),
    callCount: burst.callCount,
  }));
  return { ...calls, rows };
}
