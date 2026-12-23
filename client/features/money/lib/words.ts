import { count, DAY_MS, dayStart } from '@/lib/ist';
import type { FiredRule } from '../api/use-money';

/** ₹1,50,000 and ₹4,800.50 */
export const rupees = (amount: number, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount);

const share = (value: number) => `${Math.round(value * 100)} of 100`;
const SIGNS: Record<string, (rule: FiredRule) => string> = {
  HIGH_FAN_IN: (r) => `${count(r.value)} different accounts paid into it. Noted above ${r.threshold}.`,
  HIGH_FAN_OUT: (r) => `It paid ${count(r.value)} different accounts. Noted above ${r.threshold}.`,
  HIGH_PASS_THROUGH: (r) => `Of the money that came in, ${share(r.value)} rupees went out again within 24 hours. Noted from ${share(r.threshold)}.`,
  NIGHT_ACTIVITY: (r) => `Of the transfers with a known time, ${share(r.value)} were made between 22:00 and 06:00 Indian time. Noted from ${share(r.threshold)}.`,
  ROUND_AMOUNTS: (r) => `Of the transfers, ${share(r.value)} are whole thousands of ₹5,000 or more. Noted from ${share(r.threshold)}.`,
  STRUCTURING: (r) => `${count(r.value)} ${r.value === 1 ? 'amount lies' : 'amounts lie'} just below the limit at which a bank has to report.`,
  DORMANT_TO_ACTIVE: (r) => `It was quiet for ${count(Math.round(r.value))} days and then in use again. Noted above ${r.threshold} days.`,
  HIGH_TURNOVER_VS_INCOME: (r) => `${r.value.toFixed(1)} times the declared income went through it. Noted above ${r.threshold}.`,
  SHARED_VPA: (r) => `Its UPI handle is also recorded for ${count(r.value)} other ${r.value === 1 ? 'account' : 'accounts'}.`,
};
/** A rule as the fact behind it, with the limit it is measured by. */
export const signInWords = (rule: FiredRule) =>
  SIGNS[rule.rule]?.(rule) ?? `${rule.rule.replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}: ${Number(rule.value.toFixed(2))} (limit ${rule.threshold}).`;

/** Reads and writes what is chosen on the screen. It stands in the address. */
export type Get = (key: string) => string;
export type Choose = (changes: Record<string, string | null | undefined>) => void;

export const TRANSFER_KEYS = ['of', 'with', 'way', 'mode', 'from', 'to', 'min', 'max', 'text', 'sort', 'page'] as const;
export type TransferChoice = Partial<Record<(typeof TRANSFER_KEYS)[number], string>>;

/** Opens the list of transfers with this filter and nothing left over from the last one. */
export const transfersAddress = (choice: TransferChoice): Record<string, string | null> => ({
  tab: 'transfers', ...Object.fromEntries(TRANSFER_KEYS.map((key) => [key, choice[key] ?? null])),
});

const SORTS: Record<string, { sort: string; order: string }> = {
  oldest: { sort: 'time', order: 'asc' },
  largest: { sort: 'amount', order: 'desc' },
  smallest: { sort: 'amount', order: 'asc' },
};

/** What the server is asked for. Days are days in India, and the last one is part of it. */
export function transferQuery(get: Get): Record<string, string> {
  const query: Record<string, string> = {};
  const put = (key: string, value: string | null | undefined) => { if (value) query[key] = value; };
  put('accountId', get('of'));
  put('otherId', get('of') && get('with'));
  put('way', get('of') && get('way'));
  put('mode', get('mode'));
  put('from', get('from') && dayStart(get('from')).toISOString());
  put('to', get('to') && new Date(dayStart(get('to')).getTime() + DAY_MS).toISOString());
  put('min', get('min'));
  put('max', get('max'));
  put('text', get('text'));
  const sort = SORTS[get('sort')];
  if (sort) Object.assign(query, sort);
  return query;
}
