import { describe, expect, it } from 'bun:test';
import { normaliseBankRows } from './bank.importer.js';
import { parseIndianDate } from './normalise-date.js';
import { parseDrCrDirection } from './normalise-amount.js';
import { normalisePhone } from './normalise-phone.js';
import { DateColumn } from './read-when.js';
import type { ColumnMapping } from './types.js';

async function read(mapping: ColumnMapping, data: Record<string, string>[]) {
  const out = [];
  async function* rows() {
    yield* data;
  }
  for await (const result of normaliseBankRows(rows(), mapping, null)) out.push(result);
  return out;
}
const good = (results: Awaited<ReturnType<typeof read>>) => results.flatMap((r) => ('row' in r ? [r.row] : []));

describe('dates of one column', () => {
  it('are month first only when the column can be nothing else', () => {
    const order = (...days: string[]) => {
      const column = new DateColumn();
      for (const day of days) column.add(day);
      return column.dates().reading.order;
    };
    expect(order('04/05/2026', '04/15/2026')).toBe('MDY');
    expect(order('04/05/2026', '15/04/2026')).toBe('DMY');
    expect(order('04/05/2026')).toBe('DMY');
  });

  it('are all read the same way', () => {
    const day = (raw: string, order: 'DMY' | 'MDY') => parseIndianDate(raw, [], 'Asia/Kolkata', order)?.utc.toISOString().slice(0, 10) ?? null;
    expect(day('04/05/2026', 'MDY')).toBe('2026-04-04'); // midnight in India is the evening before in UTC
    expect(day('04/15/2026', 'DMY')).toBeNull();
  });
});

describe('statement rows', () => {
  it('reads one amount column with the direction beside it', async () => {
    const mapping = { date: 'date', amount: 'amount', drCr: 'type' };
    const results = await read(mapping, [
      { date: '01/02/2026', amount: '500.00', type: 'Debit' },
      { date: '02/02/2026', amount: '750.00', type: 'CREDIT' },
      { date: '03/02/2026', amount: '20.00 Dr', type: '' },
      { date: '04/02/2026', amount: '30.00', type: '' },
    ]);
    expect(good(results).map((r) => [r.direction, r.amount.toString()])).toEqual([['DEBIT', '500'], ['CREDIT', '750'], ['DEBIT', '20']]);
    expect(results[3]).toHaveProperty('error');
  });

  it('keeps two payments that look alike, and calls a deposit by no card name', async () => {
    const row = { date: '01/02/2026', deposit: '10', mode: 'CASH DEPOSIT' };
    const plain = { date: '01/02/2026', deposit: '10', mode: 'DEPOSIT' };
    const rows = good(await read({ date: 'date', deposit: 'deposit', mode: 'mode' }, [row, row, plain]));
    expect(new Set(rows.map((r) => r.rawRowHash)).size).toBe(3);
    expect(rows.map((r) => r.mode)).toEqual(['ATM', 'ATM', 'OTHER']);
  });
});

describe('words and numbers', () => {
  it('knows the direction words', () => {
    expect(['Dr', 'DEBIT', 'Cr.', 'credit', 'PAID'].map(parseDrCrDirection)).toEqual(['DEBIT', 'DEBIT', 'CREDIT', 'CREDIT', null]);
  });

  it('does not turn a short mistyped number into a foreign one', () => {
    expect(normalisePhone('4933333')).toBeNull(); // was read as a German number
    expect(normalisePhone('+14155552671')).toBe('+14155552671');
    expect(normalisePhone('9800000001')).toBe('+919800000001');
  });
});
