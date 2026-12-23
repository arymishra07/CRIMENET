/**
 * How many records of a case fall on each day, counted in the database, so that a day is never
 * called empty only because the newest records were the ones sent. A day is a day in India.
 */
import { cdrQuery } from '../cdr/cdr.db.js';
import prisma from '../lib/db.js';
import { istSql } from '../utils/ist.js';

export interface CaseDay {
  /** 2012-07-10 */
  day: string;
  call: number;
  message: number;
  transaction: number;
  /** Notes, findings and decisions of the journal. */
  journal: number;
}

export interface CaseDays {
  days: CaseDay[];
  /** Files stand apart: the day of upload says nothing about the day something happened. */
  files: { count: number; first: string; last: string } | null;
}

const DAY = (column: string) => `to_char(${istSql(column)}, 'YYYY-MM-DD')`;

export async function getCaseDays(caseId: string): Promise<CaseDays> {
  const sql = `
    SELECT day,
      SUM(n) FILTER (WHERE kind = 'call')::int        AS call,
      SUM(n) FILTER (WHERE kind = 'message')::int     AS message,
      SUM(n) FILTER (WHERE kind = 'transaction')::int AS transaction,
      SUM(n) FILTER (WHERE kind = 'journal')::int     AS journal
    FROM (
      SELECT ${DAY('cr."occurredAt"')} AS day,
        CASE WHEN cr."callType" IN ('SMS_MO', 'SMS_MT') THEN 'message' ELSE 'call' END AS kind, COUNT(*) AS n
      FROM call_record cr WHERE cr."caseId" = $1 GROUP BY 1, 2
      UNION ALL
      SELECT ${DAY('t."occurredAt"')}, 'transaction', COUNT(*) FROM "transaction" t WHERE t."caseId" = $1 GROUP BY 1
      UNION ALL
      SELECT ${DAY('j."createdAt"')}, 'journal', COUNT(*) FROM case_journal_entry j
      WHERE j."caseId" = $1 AND j.kind IN ('FINDING', 'DECISION', 'NOTE') GROUP BY 1
    ) counted
    GROUP BY day
    ORDER BY day DESC
    LIMIT 10001`;
  const [{ rows }, files] = await Promise.all([
    cdrQuery<{ day: string } & Record<'call' | 'message' | 'transaction' | 'journal', number | null>>(sql, [caseId]),
    prisma.evidenceFile.aggregate({ where: { caseId }, _count: true, _min: { uploadedAt: true }, _max: { uploadedAt: true } }),
  ]);
  const { _min: first, _max: last } = files;
  return {
    days: rows
      .map((r) => ({ day: r.day, call: r.call ?? 0, message: r.message ?? 0, transaction: r.transaction ?? 0, journal: r.journal ?? 0 }))
      .reverse(),
    files: first.uploadedAt && last.uploadedAt
      ? { count: files._count, first: first.uploadedAt.toISOString(), last: last.uploadedAt.toISOString() }
      : null,
  };
}
