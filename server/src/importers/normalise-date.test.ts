import { expect, test, describe } from 'bun:test';
import { parseIndianDate, inferDayFirstFromSample } from './normalise-date.js';

describe('normalise-date', () => {
  test('DD/MM/YYYY parses to correct UTC', () => {
    const res = parseIndianDate('03/04/2026 14:30:00');
    expect(res).not.toBeNull();
    // 3 April 2026 14:30 IST = 3 April 2026 09:00 UTC
    expect(res!.utc.toISOString()).toBe('2026-04-03T09:00:00.000Z');
    expect(res!.ambiguous).toBe(true); // 03 and 04 are <= 12
  });

  test('DD/MM/YYYY unambiguous', () => {
    const res = parseIndianDate('15/04/2026 14:30:00');
    expect(res!.ambiguous).toBe(false); // 15 > 12
    expect(res!.utc.toISOString()).toBe('2026-04-15T09:00:00.000Z');
  });

  test('ISO YYYY-MM-DD', () => {
    const res = parseIndianDate('2026-04-03 14:30:00');
    expect(res!.ambiguous).toBe(false); // yyyy format is not ambiguous
    expect(res!.utc.toISOString()).toBe('2026-04-03T09:00:00.000Z');
  });

  test('inferDayFirstFromSample', () => {
    expect(inferDayFirstFromSample(['03/04/2026', '12/05/2026'])).toBeNull();
    expect(inferDayFirstFromSample(['03/04/2026', '15/05/2026'])).toBe(true);
    expect(inferDayFirstFromSample(['04/15/2026'])).toBe(false);
  });
});
