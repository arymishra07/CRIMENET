/**
 * Transfers that stand out, by plain statistics. No trained model.
 *
 *   Amount:    each transfer against the 30 before it on the same account. An account with fewer
 *              than 5 earlier transfers is compared with every transfer on the case instead.
 *   Frequency: transfers on an account in one day against its 30 days before.
 *
 * Both use a z-score and the 1.5 x interquartile range rule.
 */
import prisma from '../../lib/db.js';

type Method = 'z_score' | 'iqr' | 'both';

export interface TransactionAnomaly {
  transactionId: string;
  fromAccountId: string | null;
  toAccountId: string | null;
  amount: number;
  occurredAt: Date;
  zScore: number | null;
  isIqrOutlier: boolean;
  method: Method;
  comparedWith: 'account' | 'case';
  sourceEvidenceIds: string[];
}

export interface FrequencyAnomaly {
  accountId: string;
  /** The day in India, as YYYY-MM-DD. */
  day: string;
  count: number;
  usualPerDay: number;
  /** How many days before it were looked at. */
  daysCompared: number;
  zScore: number | null;
  isIqrOutlier: boolean;
  method: Method;
  transactionIds: string[];
  sourceEvidenceIds: string[];
}

interface Transfer {
  id: string;
  fromAccountId: string | null;
  toAccountId: string | null;
  amount: number;
  occurredAt: Date;
  sourceEvidenceId: string | null;
}

const WINDOW = 30;
const MIN_TRANSFERS = 5;
const MIN_DAYS = 7;
/** Below this many transfers in a day, a busy day is not worth pointing out. */
const MIN_IN_A_DAY = 5;
/** Among very steady numbers the statistics call a small change extreme. */
const MIN_CHANGE = 0.5;

const DAY_MS = 86_400_000;
const INDIA_OFFSET_MS = 5.5 * 3_600_000;
const indiaDay = (at: Date) => Math.floor((at.getTime() + INDIA_OFFSET_MS) / DAY_MS);

interface Baseline {
  mean: number;
  sd: number;
  median: number;
  lower: number;
  upper: number;
}

function baselineOf(values: number[]): Baseline {
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(1, values.length - 1);
  const sorted = [...values].sort((a, b) => a - b);
  const q1 = sorted[Math.floor(sorted.length * 0.25)]!;
  const q3 = sorted[Math.floor(sorted.length * 0.75)]!;
  const reach = 1.5 * (q3 - q1);
  return { mean, sd: Math.sqrt(variance), median: sorted[Math.floor(sorted.length / 2)]!, lower: q1 - reach, upper: q3 + reach };
}

function judge(value: number, base: Baseline, zThreshold: number) {
  if (Math.abs(value - base.median) < MIN_CHANGE * base.median) return null;
  const zScore = base.sd > 0 ? (value - base.mean) / base.sd : null;
  const isZ = zScore !== null && Math.abs(zScore) > zThreshold;
  const isIqrOutlier = value < base.lower || value > base.upper;
  if (!isZ && !isIqrOutlier) return null;
  const method: Method = isZ && isIqrOutlier ? 'both' : isZ ? 'z_score' : 'iqr';
  return { zScore, isIqrOutlier, method };
}

const filesOf = (transfers: Transfer[]) =>
  [...new Set(transfers.flatMap((t) => t.sourceEvidenceId ?? []))].sort();

const accountsOf = (t: Transfer) =>
  [...new Set([t.fromAccountId, t.toAccountId])].filter((id): id is string => id !== null);

const strength = (row: { zScore: number | null }) => Math.abs(row.zScore ?? 0);

/** `transfers` must be oldest first. */
export function unusualAmounts(transfers: Transfer[], zThreshold = 3): TransactionAnomaly[] {
  if (transfers.length < MIN_TRANSFERS) return [];
  const wholeCase = baselineOf(transfers.map((t) => t.amount));
  const earlier = new Map<string, number[]>();
  const found: TransactionAnomaly[] = [];

  for (const t of transfers) {
    const accounts = accountsOf(t);
    const histories = accounts.map((id) => earlier.get(id) ?? []).filter((h) => h.length >= MIN_TRANSFERS);
    const comparedWith = histories.length > 0 ? 'account' : 'case';
    const verdicts = (histories.length > 0 ? histories.map(baselineOf) : [wholeCase])
      .flatMap((base) => judge(t.amount, base, zThreshold) ?? [])
      .sort((a, b) => strength(b) - strength(a));
    if (verdicts[0]) {
      found.push({
        transactionId: t.id,
        fromAccountId: t.fromAccountId,
        toAccountId: t.toAccountId,
        amount: t.amount,
        occurredAt: t.occurredAt,
        ...verdicts[0],
        comparedWith,
        sourceEvidenceIds: filesOf([t]),
      });
    }
    for (const id of accounts) earlier.set(id, [...(earlier.get(id) ?? []), t.amount].slice(-WINDOW));
  }
  return found.sort((a, b) => strength(b) - strength(a));
}

export function busyDays(transfers: Transfer[], zThreshold = 3): FrequencyAnomaly[] {
  const byAccount = new Map<string, Map<number, Transfer[]>>();
  for (const t of transfers) {
    const day = indiaDay(t.occurredAt);
    for (const id of accountsOf(t)) {
      const days = byAccount.get(id) ?? new Map<number, Transfer[]>();
      const sameDay = days.get(day) ?? [];
      sameDay.push(t);
      days.set(day, sameDay);
      byAccount.set(id, days);
    }
  }

  const found: FrequencyAnomaly[] = [];
  for (const [accountId, days] of byAccount) {
    const firstDay = Math.min(...days.keys());
    for (const [day, onDay] of days) {
      const daysCompared = Math.min(WINDOW, day - firstDay);
      if (onDay.length < MIN_IN_A_DAY || daysCompared < MIN_DAYS) continue;
      // A day without a transfer counts as zero.
      const before = Array.from({ length: daysCompared }, (_, i) => days.get(day - 1 - i)?.length ?? 0);
      const base = baselineOf(before);
      const verdict = judge(onDay.length, base, zThreshold);
      if (!verdict || onDay.length < base.mean) continue;
      found.push({
        accountId,
        day: new Date(day * DAY_MS).toISOString().slice(0, 10),
        count: onDay.length,
        usualPerDay: base.mean,
        daysCompared,
        ...verdict,
        transactionIds: onDay.map((t) => t.id),
        sourceEvidenceIds: filesOf(onDay),
      });
    }
  }
  return found.sort((a, b) => strength(b) - strength(a) || b.count - a.count);
}

export async function detectTransactionAnomalies(
  caseId: string,
): Promise<{ amounts: TransactionAnomaly[]; busyDays: FrequencyAnomaly[] }> {
  const rows = await prisma.transaction.findMany({
    where: { caseId },
    orderBy: { occurredAt: 'asc' },
    select: { id: true, fromAccountId: true, toAccountId: true, amount: true, occurredAt: true, sourceEvidenceId: true },
  });
  const transfers = rows.map((row) => ({ ...row, amount: Number(row.amount) }));
  return { amounts: unusualAmounts(transfers), busyDays: busyDays(transfers) };
}
