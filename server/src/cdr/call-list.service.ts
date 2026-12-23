/**
 * The calls and messages of one case themselves, line by line, with the file and the row of each.
 * A number of a protected person (BNS s.72, JJ Act s.74) is not named.
 *
 * Who was at a tower is asked with a warrant (`tower-dump`). So the tower of a call stands in the list
 * of one number only, never beside all numbers of the case.
 */
import { loadCasePeople, protectedAssets } from '../cases/case-entities.service.js';
import { decoyIds } from '../dlp/tripwire-scope.js';
import { AppError } from '../types/app-error.js';
import { csvTable, csvTime, indianDay } from '../utils/csv.js';
import { istSql } from '../utils/ist.js';
import { KIND_WORDS } from './call-words.js';
import type { CallDay, CallFilter, CallList, CallListQuery, CallListRow, CaseCell, DayEnd } from './call-list.schemas.js';
import { CDR_MAX_ROWS, cdrQuery, dateRangeClause } from './cdr.db.js';
import type { CdrPage } from './cdr.db.js';
import { sourceJoin, sourceJson } from './subject.js';

const HOUR = `EXTRACT(HOUR FROM ${istSql('cr."occurredAt"')})`;
const PARTIES = `
  JOIN phone caller ON caller.id = cr."callerPhoneId"
  JOIN phone callee ON callee.id = cr."calleePhoneId"`;
const KIND = `CASE WHEN cr."callType" IN ('SMS_MO', 'SMS_MT') THEN 'message' WHEN cr."callType" = 'DATA' THEN 'data'
  WHEN cr."callType" IN ('VOICE_MO', 'VOICE_MT') THEN 'call' ELSE 'other' END`;
const TYPES = { call: ['VOICE_MO', 'VOICE_MT', 'OTHER'], message: ['SMS_MO', 'SMS_MT'], data: ['DATA'] } as const;
const SORT = { time: 'cr."occurredAt"', duration: 'cr."durationSeconds"' } as const;
const HIDDEN = 'Protected number';

const hiddenPhones = async (caseId: string) => protectedAssets((await loadCasePeople(caseId)).protectedIds);

/** What of the case's records is wanted. Column names are fixed here; every value is bound. */
function whereOf(caseId: string, f: CallFilter) {
  const params: unknown[] = [caseId];
  const bind = (value: unknown) => `$${params.push(value)}`;
  const parts = ['cr."caseId" = $1'];
  if (f.number) {
    const n = bind(f.number);
    const other = f.other ? bind(f.other) : null;
    const made = `(caller.number = ${n}${other ? ` AND callee.number = ${other}` : ''})`;
    const received = `(callee.number = ${n}${other ? ` AND caller.number = ${other}` : ''})`;
    parts.push(f.way === 'made' ? made : f.way === 'received' ? received : `(${made} OR ${received})`);
  }
  if (f.kind) parts.push(`cr."callType" IN (${TYPES[f.kind].map((type) => `'${type}'`).join(', ')})`);
  if (f.from) parts.push(`cr."occurredAt" >= ${bind(f.from)}`);
  if (f.to) parts.push(`cr."occurredAt" < ${bind(f.to)}`);
  if (f.cell) parts.push(`cr."firstCellId" = ${bind(f.cell)}`);
  if (f.circle) parts.push(`cr."roamingCircle" = ${bind(f.circle)}`);
  if (f.night !== undefined) parts.push(`${f.night ? '' : 'NOT '}(${HOUR} >= 22 OR ${HOUR} < 6)`);
  return { where: parts.join(' AND '), params, bind };
}

type Stored = Omit<CallListRow, 'caller' | 'callee'> & { caller: string; callee: string; callerId: string; calleeId: string };

async function read(caseId: string, f: CallFilter, limit: number, offset: number): Promise<{ rows: Stored[]; total: number }> {
  if (f.cell && !f.number) throw AppError.badRequest(400, 'Choose a number as well. Who was at a tower is asked under "A place and time", with a warrant.');
  const { where, params, bind } = whereOf(caseId, f);
  const count = cdrQuery<{ total: number }>(`SELECT COUNT(*)::int AS total FROM call_record cr ${PARTIES} WHERE ${where}`, [...params]);
  const sql = `
    SELECT cr.id, cr."occurredAt" AS at, ${KIND} AS kind,
      caller.id AS "callerId", caller.number AS caller, callee.id AS "calleeId", callee.number AS callee,
      cr."durationSeconds" AS seconds, ${f.number ? 'cr."firstCellId"' : 'NULL'} AS "cellId", ${f.number ? 'cr.lac' : 'NULL'} AS lac, cr.imei, cr."roamingCircle" AS circle,
      ${sourceJson('cr')} AS source
    FROM call_record cr ${PARTIES} ${sourceJoin('cr')}
    WHERE ${where}
    ORDER BY ${SORT[f.sort]} ${f.order === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, cr."occurredAt" DESC, cr.id
    LIMIT ${bind(limit)} OFFSET ${bind(offset)}`;
  const [{ rows }, counted] = await Promise.all([cdrQuery<Stored>(sql, params), count]);
  return { rows, total: counted.rows[0]?.total ?? 0 };
}

export async function listCalls(caseId: string, query: CallListQuery): Promise<CallList> {
  const { page, pageSize, ...filter } = query;
  const [{ rows, total }, hidden] = await Promise.all([read(caseId, filter, pageSize, (page - 1) * pageSize), hiddenPhones(caseId)]);
  return {
    rows: rows.map(({ callerId, calleeId, ...row }) => ({
      ...row,
      caller: hidden.has(callerId) ? null : row.caller,
      callee: hidden.has(calleeId) ? null : row.callee,
      // The record carries one handset. Beside a number that is not named it would name it.
      imei: hidden.has(callerId) || hidden.has(calleeId) ? null : row.imei,
    })),
    total,
    page,
    pageSize,
  };
}

/** The same lines as a file. What does not fit is said in its last line, with the number. */
export async function callsCsv(caseId: string, filter: CallFilter): Promise<{ csv: string; rows: number; total: number }> {
  const [{ rows: found, total }, hidden, decoys] = await Promise.all([
    read(caseId, filter, CDR_MAX_ROWS, 0),
    hiddenPhones(caseId),
    decoyIds('PHONE').then((ids) => new Set(ids)),
  ]);
  const rows = found.filter((r) => !decoys.has(r.callerId) && !decoys.has(r.calleeId));
  const csv = csvTable(
    ['Time (IST)', 'From', 'To', 'Kind', 'Seconds', 'Cell', 'LAC', 'IMEI', 'Roaming circle', 'File', 'Row in the file'],
    rows.map((r) => [
      csvTime(r.at),
      hidden.has(r.callerId) ? HIDDEN : r.caller,
      hidden.has(r.calleeId) ? HIDDEN : r.callee,
      KIND_WORDS[r.kind], r.seconds, r.cellId, r.lac,
      hidden.has(r.callerId) || hidden.has(r.calleeId) ? null : r.imei,
      r.circle, r.source.fileName, r.source.row,
    ]),
    total > CDR_MAX_ROWS ? `Only the first ${CDR_MAX_ROWS} of ${total} records are in this file. Narrow the filter for the rest.` : undefined,
  );
  return { csv, rows: rows.length, total };
}

type DayRow = { day: string; calls: number; at: Date; other: string; otherId: string; made: boolean; seconds: number | null; source: DayEnd['source']; up: number };

/** The first and the last call of each day in India, for one number. Messages and data are left out: they are often sent by machines. */
export async function dailyCalls(caseId: string, target: string, range?: { start?: Date; end?: Date }): Promise<CdrPage<CallDay>> {
  const { clause, args } = dateRangeClause('cr."occurredAt"', range?.start, range?.end, 3);
  const sql = `
    WITH mine AS (
      SELECT ${indianDay('cr."occurredAt"')} AS day, cr.id, cr."occurredAt" AS at, caller.number = $2 AS made,
        CASE WHEN caller.number = $2 THEN callee.number ELSE caller.number END AS other,
        CASE WHEN caller.number = $2 THEN callee.id ELSE caller.id END AS "otherId",
        cr."durationSeconds" AS seconds, ${sourceJson('cr')} AS source
      FROM call_record cr ${PARTIES} ${sourceJoin('cr')}
      WHERE cr."caseId" = $1 AND (caller.number = $2 OR callee.number = $2)
        AND cr."callType" NOT IN ('SMS_MO', 'SMS_MT', 'DATA') ${clause}
    ), placed AS (
      SELECT *, COUNT(*) OVER (PARTITION BY day)::int AS calls,
        ROW_NUMBER() OVER (PARTITION BY day ORDER BY at, id)::int AS up,
        ROW_NUMBER() OVER (PARTITION BY day ORDER BY at DESC, id DESC)::int AS down
      FROM mine
    )
    SELECT day, calls, at, other, "otherId", made, seconds, source, up FROM placed
    WHERE up = 1 OR down = 1
    ORDER BY day DESC, at, id
    LIMIT 10001`;
  const [found, hidden] = await Promise.all([cdrQuery<DayRow>(sql, [caseId, target, ...args]), hiddenPhones(caseId)]);
  const days = new Map<string, CallDay>();
  for (const { day, calls, at, other, otherId, made, seconds, source, up } of found.rows) {
    const end: DayEnd = { at, other: hidden.has(otherId) ? null : other, made, seconds, source };
    // A day with one call has one row, which is both ends of it.
    const known = days.get(day);
    if (known) known.last = end;
    else if (up === 1) days.set(day, { day, calls, first: end, last: end });
  }
  return { rows: [...days.values()], truncated: found.truncated, message: found.message };
}

/** The cells named in the case's records, busiest first, with the address where the tower list has one. */
export async function caseCells(caseId: string): Promise<CdrPage<CaseCell>> {
  return cdrQuery<CaseCell>(`
    SELECT cr."firstCellId" AS "cellId", cr.lac, COUNT(*)::int AS records, MIN(ct.address) AS address,
      MIN(cr."occurredAt") AS "firstSeen", MAX(cr."occurredAt") AS "lastSeen"
    FROM call_record cr
    LEFT JOIN cell_tower ct ON ct."cellId" = cr."firstCellId" AND ct.lac = cr.lac
    WHERE cr."caseId" = $1 AND cr."firstCellId" IS NOT NULL
    GROUP BY cr."firstCellId", cr.lac
    ORDER BY records DESC, "cellId"
    LIMIT 10001`, [caseId]);
}
