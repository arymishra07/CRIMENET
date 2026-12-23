/** Compares what was read with what is printed on the invented papers. It counts; it makes no mark of the counts. */
import { sameName } from '../../src/finance/document-reader.js';
import type { FirFieldName } from '../../src/parsers/pdf/fir-critical.js';
import { FIR_FIELDS } from '../../src/parsers/pdf/fir-critical.js';
import { canonical, says } from '../../src/parsers/pdf/typed-values.js';
import type { BillFieldView } from '../../src/second-reader/bill-fields.js';
import type { Wanted } from '../benchmark/cases.js';

/** open: no value, or two that differ. extra: a value for something that is not printed on the paper. */
export type Mark = 'right' | 'wrong' | 'open' | 'extra' | 'rightly open';
export interface Marks { today: Mark; withReader: Mark; /** Both gave a value and the two are not the same. */ differ: boolean }

/** Our own value stays when there is one, as in the product. Else what the second reader pointed to, if that is one value. */
export function markBill({ field, ours, second }: BillFieldView, printed: string | undefined): Marks {
  const same = (a: string, b: string) => (field === 'issuer' ? sameName(a) === sameName(b) : a === b);
  const mark = (value: string | null): Mark => (printed === undefined ? (value === null ? 'rightly open' : 'extra') : value === null ? 'open' : same(value, printed) ? 'right' : 'wrong');
  const values = second.flatMap(({ value }) => (value === null ? [] : [value]));
  const pointed = values.length > 0 && values.every((value) => same(value, values[0]!)) ? values[0]! : null;
  return { today: mark(ours), withReader: mark(ours ?? pointed), differ: ours !== null && values.some((value) => !same(value, ours)) };
}

/** `wanted` is the value printed on the form, or the parts that have to be in it. */
export function markField(field: FirFieldName, wanted: Exclude<Wanted, null>, value: string | null): Mark {
  if (value === null) return 'open';
  const kind = FIR_FIELDS[field];
  const parts = typeof wanted === 'object' && 'has' in wanted ? [wanted.has].flat() : [String(wanted)];
  const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
  const whole = parts.length === 1 && typeof wanted !== 'object';
  return parts.every((part) => (whole ? canonical(kind, value) === canonical(kind, part) || says(value, kind, part) : plain(value).includes(part))) ? 'right' : 'wrong';
}

export const tally = (marks: Mark[]): Record<Mark, number> => {
  const counts: Record<Mark, number> = { right: 0, wrong: 0, open: 0, extra: 0, 'rightly open': 0 };
  for (const mark of marks) counts[mark]++;
  return counts;
};
