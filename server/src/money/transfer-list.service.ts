/**
 * The transfers of one case themselves, line by line, with the file and the row of each, and the
 * accounts they run between. An account of a protected person (BNS s.72, JJ Act s.74) is not named.
 */
import { loadCasePeople, protectedAssets } from '../cases/case-entities.service.js';
import { cdrQuery } from '../cdr/cdr.db.js';
import type { CdrPage } from '../cdr/cdr.db.js';
import { decoyIds } from '../dlp/tripwire-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { csvTable, csvTime } from '../utils/csv.js';
import { hasTimeOfDay } from '../utils/ist.js';
import type { CaseAccount, TransferFilter, TransferList, TransferListQuery, TransferRow } from './transfer-list.schemas.js';

/** Lines in one file. What is beyond is named in its last line. */
export const TRANSFER_FILE_LIMIT = 10_000;
const HIDDEN = 'Protected account';

const hiddenAccounts = async (caseId: string) => protectedAssets((await loadCasePeople(caseId)).protectedIds);

function whereOf(caseId: string, f: TransferFilter): Prisma.TransactionWhereInput {
  const all: Prisma.TransactionWhereInput[] = [{ caseId }];
  const { accountId, otherId, way } = f;
  if (accountId) {
    const sent = { fromAccountId: accountId, ...(otherId && { toAccountId: otherId }) };
    const got = { toAccountId: accountId, ...(otherId && { fromAccountId: otherId }) };
    all.push(way === 'out' ? sent : way === 'in' ? got : { OR: [sent, got] });
  }
  if (f.mode) all.push({ mode: f.mode });
  if (f.from || f.to) all.push({ occurredAt: { gte: f.from, lt: f.to } });
  if (f.min !== undefined || f.max !== undefined) all.push({ amount: { gte: f.min, lte: f.max } });
  if (f.text) {
    const contains = { contains: f.text, mode: 'insensitive' as const };
    all.push({ OR: [{ counterpartyRaw: contains }, { narration: contains }, { referenceNo: contains }] });
  }
  return { AND: all };
}

const party = { select: { id: true, accountNumber: true, bankName: true } } as const;
const columns = {
  id: true, occurredAt: true, amount: true, currency: true, mode: true, counterpartyRaw: true, narration: true, referenceNo: true,
  sourceRow: true, fromAccount: party, toAccount: party, sourceEvidence: { select: { id: true, originalFileName: true } },
} satisfies Prisma.TransactionSelect;
type Stored = Prisma.TransactionGetPayload<{ select: typeof columns }>;

function rowOf(t: Stored, hidden: Set<string>): TransferRow {
  const side = (account: Stored['fromAccount']) =>
    account && (hidden.has(account.id)
      ? { id: null, label: HIDDEN, bank: null }
      : { id: account.id, label: account.accountNumber, bank: account.bankName });
  // The words of the bank often carry the name or the number of the account that is not to be named.
  const masked = Boolean((t.fromAccount && hidden.has(t.fromAccount.id)) || (t.toAccount && hidden.has(t.toAccount.id)));
  return {
    id: t.id,
    at: t.occurredAt,
    hasTime: hasTimeOfDay(t.occurredAt),
    from: side(t.fromAccount),
    to: side(t.toAccount),
    otherParty: masked ? null : t.counterpartyRaw,
    amount: Number(t.amount),
    currency: t.currency,
    mode: t.mode,
    narration: masked ? null : t.narration,
    reference: t.referenceNo,
    source: { evidenceId: t.sourceEvidence?.id ?? null, fileName: t.sourceEvidence?.originalFileName ?? null, row: t.sourceRow },
  };
}

const orderOf = (f: TransferFilter): Prisma.TransactionOrderByWithRelationInput[] => [
  f.sort === 'amount' ? { amount: f.order } : { occurredAt: f.order },
  { occurredAt: 'desc' },
  { id: 'asc' },
];

export async function listTransfers(caseId: string, query: TransferListQuery): Promise<TransferList> {
  const { page, pageSize } = query;
  const where = whereOf(caseId, query);
  const [rows, total, hidden] = await Promise.all([
    prisma.transaction.findMany({ where, orderBy: orderOf(query), skip: (page - 1) * pageSize, take: pageSize, select: columns }),
    prisma.transaction.count({ where }),
    hiddenAccounts(caseId),
  ]);
  return { rows: rows.map((t) => rowOf(t, hidden)), total, page, pageSize };
}

export async function transfersCsv(caseId: string, filter: TransferFilter): Promise<{ csv: string; rows: number; total: number }> {
  const where = whereOf(caseId, filter);
  const [found, total, hidden, decoys] = await Promise.all([
    prisma.transaction.findMany({ where, orderBy: orderOf(filter), take: TRANSFER_FILE_LIMIT, select: columns }),
    prisma.transaction.count({ where }),
    hiddenAccounts(caseId),
    decoyIds('BANK_ACCOUNT').then((ids) => new Set(ids)),
  ]);
  const rows = found
    .filter((t) => !decoys.has(t.fromAccount?.id ?? '') && !decoys.has(t.toAccount?.id ?? ''))
    .map((t) => rowOf(t, hidden));
  const csv = csvTable(
    ['Time (IST)', 'From account', 'To account', 'Other party as written', 'Amount', 'Currency', 'Mode', 'Narration', 'Reference', 'File', 'Row in the file'],
    rows.map((r) => [
      // A statement that gives only the date must not look as if it gave midnight.
      r.hasTime ? csvTime(r.at) : csvTime(r.at).slice(0, 10),
      r.from?.label ?? null, r.to?.label ?? null, r.otherParty, r.amount.toFixed(2), r.currency, r.mode, r.narration, r.reference,
      r.source.fileName, r.source.row,
    ]),
    total > TRANSFER_FILE_LIMIT ? `Only the first ${TRANSFER_FILE_LIMIT} of ${total} transfers are in this file. Narrow the filter for the rest.` : undefined,
  );
  return { csv, rows: rows.length, total };
}

/** Every account in the case's transfers with what came in and what went out, busiest first. */
export async function caseAccounts(caseId: string): Promise<CdrPage<CaseAccount>> {
  const sql = `
    WITH moves AS (
      SELECT t."toAccountId" AS account, t.amount AS got, 0::numeric AS sent, t."occurredAt" AS at
      FROM "transaction" t WHERE t."caseId" = $1 AND t."toAccountId" IS NOT NULL
      UNION ALL
      SELECT t."fromAccountId", 0::numeric, t.amount, t."occurredAt"
      FROM "transaction" t WHERE t."caseId" = $1 AND t."fromAccountId" IS NOT NULL
    )
    SELECT a.id, a."accountNumber" AS label, a."bankName" AS bank, COUNT(*)::int AS transfers,
      SUM(got)::float8 AS "moneyIn", SUM(sent)::float8 AS "moneyOut", MIN(at) AS "firstAt", MAX(at) AS "lastAt"
    FROM moves JOIN bank_account a ON a.id = moves.account
    GROUP BY a.id
    ORDER BY transfers DESC, SUM(got) + SUM(sent) DESC, a.id
    LIMIT 10001`;
  const [found, hidden] = await Promise.all([cdrQuery<Omit<CaseAccount, 'protected'>>(sql, [caseId]), hiddenAccounts(caseId)]);
  let unnamed = 0;
  return {
    ...found,
    rows: found.rows.map((a) =>
      hidden.has(a.id)
        ? { ...a, id: `protected-${++unnamed}`, label: HIDDEN, bank: null, protected: true }
        : { ...a, protected: false }),
  };
}
