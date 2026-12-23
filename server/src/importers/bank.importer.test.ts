import { expect, test, describe } from 'bun:test';
import { normaliseBankRows } from './bank.importer.js';
import type { ColumnMapping } from './types.js';

describe('bank.importer', () => {
  test('normalises Bank row, extracting counterparty and parsing lakh amounts', async () => {
    async function* rows() {
      yield { date: '15/04/2026', narration: 'UPI/123456789012/Payment/abc@okaxis', withdrawal: '1,25,000.00' };
    }
    const mapping: ColumnMapping = { date: 'date', narration: 'narration', withdrawal: 'withdrawal' };
    
    const results = [];
    for await (const r of normaliseBankRows(rows(), mapping, null)) {
      results.push(r);
    }
    
    expect(results.length).toBe(1);
    const row = (results[0] as any).row;
    expect(row.amount.toString()).toBe('125000');
    expect(row.direction).toBe('DEBIT');
    expect(row.referenceNo).toBe('123456789012');
    expect(row.mode).toBe('UPI');
  });
});

describe('bank.importer amount columns', () => {
  const mapping: ColumnMapping = { date: 'date', withdrawal: 'withdrawal', deposit: 'deposit' };

  async function run(withdrawal: string, deposit: string) {
    async function* rows() {
      yield { date: '15/04/2026', withdrawal, deposit };
    }
    for await (const r of normaliseBankRows(rows(), mapping, null)) return r;
    throw new Error('no result');
  }

  test('a 0.00 withdrawal column does not hide the deposit', async () => {
    for (const blank of ['0.00', '0', '-', '']) {
      const r = await run(blank, '5,000.00');
      if ('error' in r) throw new Error(r.error);
      expect([r.row.direction, r.row.amount.toString()]).toEqual(['CREDIT', '5000']);
    }
  });

  test('a row with no amount, or with two, is rejected rather than guessed', async () => {
    expect(await run('0.00', '0.00')).toHaveProperty('error');
    expect(await run('10.00', '20.00')).toHaveProperty('error');
    expect(await run('abc', '20.00')).toHaveProperty('error');
  });
});
