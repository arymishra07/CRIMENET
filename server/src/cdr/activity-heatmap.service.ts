/**
 * activityHeatmap — 24×7 grid of call counts (hour × weekday) for a target.
 * Weekday: 0=Sunday … 6=Saturday (PostgreSQL EXTRACT DOW convention).
 * Times are expressed in IST (UTC+5:30).
 */
import { cdrQuery, dateRangeClause } from './cdr.db.js';
import type { CdrPage } from './cdr.db.js';
import type { ActivityHeatmapCell } from './cdr.schemas.js';
import { istSql } from '../utils/ist.js';

export async function activityHeatmap(
  caseId: string,
  target: string,
  range?: { start?: Date; end?: Date },
): Promise<CdrPage<ActivityHeatmapCell>> {
  const { clause: rangeClause, args: rangeArgs } = dateRangeClause(
    'cr."occurredAt"', range?.start, range?.end, 3,
  );

  const sql = `
    SELECT
      EXTRACT(HOUR FROM ${istSql('cr."occurredAt"')})::int AS hour,
      EXTRACT(DOW  FROM ${istSql('cr."occurredAt"')})::int AS weekday,
      COUNT(*)::int                                                           AS count
    FROM call_record cr
    JOIN phone ph ON ph.id = cr."callerPhoneId"
    WHERE cr."caseId" = $1
      AND ph.number = $2
      ${rangeClause}
    GROUP BY hour, weekday
    ORDER BY weekday, hour
  `;

  return cdrQuery<ActivityHeatmapCell>(sql, [caseId, target, ...rangeArgs]);
}
