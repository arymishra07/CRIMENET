import { describe, expect, it } from 'bun:test';
import { groupBursts } from '../cdr/bursts.js';
import { fromDbUtc } from '../utils/ist.js';
import { passedThrough } from './pass-through.js';

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 0, minutes));
const HOUR = 60 * 60_000;

describe('groupBursts', () => {
  it('reports one burst once, with the number of calls really in it', () => {
    const bursts = groupBursts([0, 1, 2, 3, 4].map(at), HOUR, 3);
    expect(bursts).toEqual([{ windowStart: at(0), windowEnd: at(4), callCount: 5 }]);
  });

  it('finds separate bursts and ignores quiet stretches', () => {
    const bursts = groupBursts([0, 1, 2, 300, 900, 901, 902].map(at), HOUR, 3);
    expect(bursts.map((b) => [b.windowStart, b.callCount])).toEqual([[at(0), 3], [at(900), 3]]);
  });
});

describe('passedThrough', () => {
  const inn = (amount: number, m: number) => ({ amount, at: at(m), incoming: true });
  const out = (amount: number, m: number) => ({ amount, at: at(m), incoming: false });

  it('does not count one credit against two payments', () => {
    expect(passedThrough([inn(1000, 0), out(900, 10), out(900, 20)], 24 * HOUR)).toBe(1000);
  });

  it('adds up credits and drops those older than the window', () => {
    expect(passedThrough([inn(500, 0), inn(500, 1), out(800, 2)], 24 * HOUR)).toBe(800);
    expect(passedThrough([inn(500, 0), out(500, 25 * 60)], 24 * HOUR)).toBe(0);
  });
});

describe('fromDbUtc', () => {
  it('reads a zoneless database time as UTC and leaves a zoned one alone', () => {
    expect(fromDbUtc('2026-01-01T10:00:00').toISOString()).toBe('2026-01-01T10:00:00.000Z');
    expect(fromDbUtc('2026-01-01T15:30:00+05:30').toISOString()).toBe('2026-01-01T10:00:00.000Z');
  });
});
