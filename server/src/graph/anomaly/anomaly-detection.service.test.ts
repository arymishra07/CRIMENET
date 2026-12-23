import { describe, expect, it } from 'bun:test';
import { busyDays, unusualAmounts } from './anomaly-detection.service.js';

let next = 0;
const transfer = (amount: number, at: string, from: string | null = 'a', to: string | null = 'b') => ({
  id: `t${next++}`,
  fromAccountId: from,
  toAccountId: to,
  amount,
  occurredAt: new Date(at),
  sourceEvidenceId: `file-of-${at.slice(0, 10)}`,
});
const onDay = (day: number, time = '10:00:00') => `2026-11-${String(day).padStart(2, '0')}T${time}Z`;
const daily = (amounts: number[], from = 'a', to: string | null = null) =>
  amounts.map((amount, i) => transfer(amount, onDay(i + 1), from, to));

describe('unusual amounts', () => {
  it('says nothing about fewer than 5 transfers', () => {
    expect(unusualAmounts(daily([100, 150, 150, 90000]))).toEqual([]);
  });

  it('leaves ordinary amounts alone', () => {
    expect(unusualAmounts(daily([100, 101, 99, 100, 102, 100, 99, 101]))).toEqual([]);
  });

  it('flags an amount far from the earlier ones on the account', () => {
    const rows = daily([100, 101, 99, 100, 102, 100, 99, 101, 10000]);
    const found = unusualAmounts(rows);
    expect(found.map((f) => f.transactionId)).toEqual([rows[8]!.id]);
    expect(found[0]).toMatchObject({ method: 'both', comparedWith: 'account', sourceEvidenceIds: ['file-of-2026-11-09'] });
  });

  it('judges an account by its own history, not by a richer account on the case', () => {
    const rich = daily([90000, 95000, 99000, 91000, 94000, 97000], 'rich');
    const poor = daily([500, 450, 520, 480, 510, 490, 60000], 'poor');
    const rows = [...rich, ...poor].sort((x, y) => x.occurredAt.getTime() - y.occurredAt.getTime());
    expect(unusualAmounts(rows).filter((f) => f.comparedWith === 'account').map((f) => f.amount)).toEqual([60000]);
  });

  it('does not call a small change on a steady account unusual', () => {
    expect(unusualAmounts(daily([500, 500, 500, 500, 500, 500, 510]))).toEqual([]);
  });

  it('does not call a small change unusual when one large transfer pulls up the average of the case', () => {
    const rows = [500, 510, 520, 530, 540, 505, 506, 507, 508, 509, 510, 511, 48000].map((amount, i) =>
      transfer(amount, onDay(i + 1), `from-${i}`, `to-${i}`),
    );
    expect(unusualAmounts(rows).map((f) => f.amount)).toEqual([48000]);
  });

  it('compares with the whole case when the account has too little history', () => {
    const found = unusualAmounts(daily([900000, 100, 110, 105, 95, 100, 98]));
    expect(found[0]).toMatchObject({ amount: 900000, comparedWith: 'case' });
  });
});

describe('busy days', () => {
  const quiet = [1, 4, 8].map((day) => transfer(500, onDay(day)));

  it('flags a day with far more transfers than the days before', () => {
    const burst = Array.from({ length: 6 }, (_, i) => transfer(500, onDay(12, `0${i}:00:00`), 'a', null));
    const found = busyDays([...quiet, ...burst]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ accountId: 'a', day: '2026-11-12', count: 6, daysCompared: 11 });
    expect(found[0]!.usualPerDay).toBeCloseTo(3 / 11);
    expect(found[0]!.transactionIds).toEqual(burst.map((t) => t.id));
    expect(found[0]!.sourceEvidenceIds).toEqual(['file-of-2026-11-12']);
  });

  it('leaves an account alone that is always this busy', () => {
    const rows = Array.from({ length: 12 }, (_, d) => Array.from({ length: 6 }, () => transfer(500, onDay(d + 1)))).flat();
    expect(busyDays(rows)).toEqual([]);
  });

  it('does not flag a day that is quieter than usual', () => {
    const rows = Array.from({ length: 12 }, (_, d) => Array.from({ length: d === 11 ? 5 : 40 }, () => transfer(500, onDay(d + 1)))).flat();
    expect(busyDays(rows)).toEqual([]);
  });

  it('says nothing about an account with under a week of records before', () => {
    const burst = Array.from({ length: 9 }, () => transfer(500, onDay(5)));
    expect(busyDays([transfer(500, onDay(1)), ...burst])).toEqual([]);
  });

  it('counts days as they are in India', () => {
    // 19:00 UTC on the 11th is 00:30 on the 12th in India.
    const late = Array.from({ length: 3 }, () => transfer(500, onDay(11, '19:00:00'), 'a', null));
    const early = Array.from({ length: 3 }, () => transfer(500, onDay(12, '04:00:00'), 'a', null));
    expect(busyDays([...quiet, ...late, ...early]).map((f) => [f.day, f.count])).toEqual([['2026-11-12', 6]]);
  });
});
