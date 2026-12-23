/** Compares facts with what was expected. It counts; it never turns the counts into one mark. */
import type { Case, Family, Wanted } from './cases.js';
import type { DrawnTruth } from './draw.js';
import type { Facts, Gathered, Looked } from './rules.js';

/**
 * - exact: every expected value is there.
 * - open: nothing is wrong, and at least one value was left open where one was expected.
 * - wrong: at least one value is another one.
 * - rejected: the file was refused although it should have been read.
 * - error: the program broke off.
 * - not-offered: this version did not have the capability. Never counted as a mistake.
 */
export type Verdict = 'exact' | 'open' | 'wrong' | 'rejected' | 'error' | 'not-offered';
export const VERDICTS: Verdict[] = ['exact', 'open', 'wrong', 'rejected', 'error', 'not-offered'];
export interface Difference { field: string; wanted: Wanted; got: unknown; verdict: 'open' | 'wrong' }
export interface Scored { id: string; family: string; area: string; module: string; verdict: Verdict; differences: Difference[]; error?: string }

const list = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);
const holds = (got: unknown, part: string) => (Array.isArray(got) ? got.includes(part) : String(got).includes(part));

export function agrees(wanted: Wanted, got: unknown): boolean {
  if (wanted === null || typeof wanted !== 'object') return got === wanted || (wanted === null && got === undefined);
  if ('oneOf' in wanted) return wanted.oneOf.includes(got as string);
  if ('from' in wanted) return typeof got === 'number' && got >= wanted.from && got <= wanted.to;
  if (got === null || got === undefined) return false;
  if ('hasNot' in wanted) return list(wanted.hasNot).every((part) => !holds(got, part));
  return list(wanted.has).every((part) => holds(got, part));
}

export function score(one: Pick<Case, 'id' | 'family' | 'area' | 'module' | 'expect' | 'open'>, looked: Looked | undefined): Scored {
  const { id, family, area, module } = one;
  const result = (verdict: Verdict, differences: Difference[] = [], error?: string): Scored => ({ id, family, area, module, verdict, differences, ...(error && { error }) });
  if (looked?.error) return result('error', [], looked.error);
  const facts = looked?.facts;
  if (!facts) return result('not-offered');
  if ('status' in facts && !('status' in one.expect) && facts.status !== 200) return result('rejected', [{ field: 'status', wanted: 200, got: `${facts.status} ${facts.detail ?? ''}`.trim(), verdict: 'wrong' }]);
  const asked = Object.entries(one.expect);
  // A list the version does not write at all is a capability it does not have; a single value is one it left open.
  const known = asked.filter(([field, wanted]) => field in facts || wanted === null || typeof wanted !== 'object');
  if (known.length === 0 || known.every(([field]) => !(field in facts))) return result('not-offered');
  const differences = known.filter(([field, wanted]) => !agrees(wanted, facts[field])).map(([field, wanted]): Difference => {
    const got = facts[field];
    const left = got === null || got === undefined || got === '' || one.open?.[field]?.includes(got as string);
    return { field, wanted, got: got ?? null, verdict: left ? 'open' : 'wrong' };
  });
  if (differences.some(({ verdict }) => verdict === 'wrong')) return result('wrong', differences);
  return result(differences.length ? 'open' : 'exact', differences);
}

export type Counts = Record<Verdict, number> & { all: number };
export const count = (scored: Array<{ verdict: Verdict }>): Counts =>
  ({ all: scored.length, ...Object.fromEntries(VERDICTS.map((verdict) => [verdict, scored.filter((one) => one.verdict === verdict).length])) as Record<Verdict, number> });

/** The range the true share lies in, 19 times out of 20 (Wilson). Only for papers drawn by chance, never for chosen cases. */
export function interval(hits: number, all: number): [number, number] | null {
  if (all === 0) return null;
  const [z, share] = [1.96, hits / all];
  const middle = share + (z * z) / (2 * all);
  const reach = z * Math.sqrt((share * (1 - share)) / all + (z * z) / (4 * all * all));
  return [middle - reach, middle + reach].map((edge) => Math.min(1, Math.max(0, edge / (1 + (z * z) / all)))) as [number, number];
}

/** The smallest measured value that is not below the given part of all values. */
export function percentile(values: number[], part: number): number | null {
  if (values.length === 0) return null;
  return [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(part * values.length) - 1)]!;
}

const FIELDS = ['kind', 'issuer', 'issuerTaxId', 'invoiceId', 'revision', 'invoiceDate', 'total', 'currency', 'taxScope'] as const;
const plainName = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const sameValue = (field: string, a: unknown, b: unknown) => (field === 'issuer' ? plainName(String(a)) === plainName(String(b)) : a === b);

export interface SeriesFamily {
  family: string; heldOut: boolean; papers: number; rejected: number; errors: number;
  /** For each field that is printed on the paper. */
  fields: Record<string, { printed: number; exact: number; open: number; wrong: number }>;
  locator: { given: number; right: number };
}
export interface PairsOfFamily { family: string; heldOut: boolean; pairs: number; truthAgrees: number; truthDiffers: number; supportedRight: number; contradictedRight: number; falseConfirmations: number; falseContradictions: number; missedAndOpen: number; confirmationsLeftOpen: number; notOffered: number }

export function scoreSeries(truth: DrawnTruth, got: Gathered, families: Record<string, Family>): { papers: SeriesFamily[]; pairs: PairsOfFamily[] } {
  const papers = new Map<string, SeriesFamily>();
  for (const [id, { family, truth: printed }] of Object.entries(truth.papers).filter(([id]) => id in got.papers)) {
    const row = papers.get(family) ?? { family, heldOut: families[family]!.heldOut, papers: 0, rejected: 0, errors: 0, fields: {}, locator: { given: 0, right: 0 } };
    papers.set(family, row);
    row.papers++;
    const { facts, error } = got.papers[id]!;
    if (error) row.errors++;
    else if (facts && 'status' in facts) row.rejected++;
    // A paper that was refused still counts below: its fields were printed and not read.
    for (const field of FIELDS) {
      if (printed[field] === undefined) continue;
      const cell = (row.fields[field] ??= { printed: 0, exact: 0, open: 0, wrong: 0 });
      const value = facts?.[field] ?? null;
      cell.printed++;
      cell[value === null ? 'open' : sameValue(field, value, printed[field]) ? 'exact' : 'wrong']++;
    }
    if (facts && 'placeOfTotal' in facts) {
      row.locator.given++;
      if (facts.placeOfTotal) row.locator.right++;
    }
  }
  const pairs = new Map<string, PairsOfFamily>();
  for (const { id, family, expect } of truth.pairs.filter((pair) => pair.id in got.pairs)) {
    const row = pairs.get(family) ?? { family, heldOut: families[family]!.heldOut, pairs: 0, truthAgrees: 0, truthDiffers: 0, supportedRight: 0, contradictedRight: 0, falseConfirmations: 0, falseContradictions: 0, missedAndOpen: 0, confirmationsLeftOpen: 0, notOffered: 0 };
    pairs.set(family, row);
    row.pairs++;
    const agree = expect === 'SUPPORTED';
    row[agree ? 'truthAgrees' : 'truthDiffers']++;
    const outcome = (got.pairs[id]!.facts as Facts | null)?.outcome;
    if (outcome === undefined) row.notOffered++;
    else if (outcome === 'SUPPORTED') row[agree ? 'supportedRight' : 'falseConfirmations']++;
    else if (outcome === 'CONTRADICTED') row[agree ? 'falseContradictions' : 'contradictedRight']++;
    else row[agree ? 'confirmationsLeftOpen' : 'missedAndOpen']++;
  }
  return { papers: [...papers.values()], pairs: [...pairs.values()] };
}
