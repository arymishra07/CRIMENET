/** Amounts, balances, numbers and durations in the spellings banks and operators use. A value nobody can be sure of is refused or left out, never guessed. */
import { describe, expect, it } from 'bun:test';
import { every } from '../../test/helpers/table-rows.js';
import { normaliseBankRows } from './bank.importer.js';
import { normaliseCdrRows, parseDuration, partyOf } from './cdr.importer.js';
import { parseIndianAmount } from './normalise-amount.js';
import type { ColumnMapping } from './types.js';

async function* one(rows: Record<string, string>[]) { yield* rows; }

const BANK: ColumnMapping = { date: 'date', withdrawal: 'debit', deposit: 'credit', amount: 'amount', drCr: 'drcr', balance: 'balance', referenceNo: 'ref' };
async function bank(row: Record<string, string>, hasMinus = false) {
  const [result] = await every(normaliseBankRows(one([{ date: '25/04/2024', debit: '', credit: '', amount: '', drcr: '', balance: '', ref: '', ...row }]), BANK, null, { hasMinus }));
  return 'error' in result! ? result.error : { direction: result!.row.direction, amount: result!.row.amount.toString(), balance: result!.row.balanceAfter?.toString() ?? null, warnings: result!.row.warnings };
}

describe('an amount', () => {
  it('is read exactly in the usual spellings', () => {
    const read = ['1,23,456.78', '₹ 500', 'Rs.500/-', 'INR 1,250.50', '500.00 Cr', 'Dr 500', '(500.00)', '500.00-', '- 500', '\u2212500', '+500', '.50', '1\u00a0000'].map((text) => parseIndianAmount(text)?.toString() ?? null);
    expect(read).toEqual(['123456.78', '500', '500', '1250.5', '500', '500', '-500', '-500', '-500', '-500', '500', '0.5', null]);
  });

  it('is nothing when it is unclear, and never a rounded one', () => {
    for (const text of ['12,50', '1.234,56', '1.23456E+05', '500 or 600', 'N/A', '1,2,3']) expect([text, parseIndianAmount(text)]).toEqual([text, null]);
    expect(parseIndianAmount('99999999999.99')!.toString()).toBe('99999999999.99');
  });
});

describe('a payment', () => {
  it('takes its direction from the column, the mark or the sign', async () => {
    expect(await bank({ debit: '500.00', credit: '0.00' })).toMatchObject({ direction: 'DEBIT', amount: '500' });
    expect(await bank({ amount: '500.00 Cr' })).toMatchObject({ direction: 'CREDIT', amount: '500' });
    expect(await bank({ amount: '500', drcr: 'DR' })).toMatchObject({ direction: 'DEBIT' });
    expect(await bank({ amount: '(500.00)' }, true)).toMatchObject({ direction: 'DEBIT', amount: '500' });
    expect(await bank({ amount: '700' }, true)).toMatchObject({ direction: 'CREDIT', amount: '700' });
  });

  it('is refused when nothing says which way the money went, or two things say it differently', async () => {
    expect(await bank({ amount: '500' })).toBeString();
    expect(await bank({ amount: '500 Dr', drcr: 'CR' })).toContain('different things');
    expect(await bank({ debit: '5', credit: '6' })).toContain('money out and money in at once');
  });

  it('is refused with a reason when its amount is lost or cannot be money, and does not stop the others', async () => {
    expect(await bank({ debit: '1.23456E+05' })).toContain('has lost digits');
    expect(await bank({ debit: '1234567890123' })).toContain('larger than any amount of money');
    expect(await bank({})).toBe('There is no amount in this row');
  });

  it('keeps the balance of an overdrawn account below zero', async () => {
    expect(await bank({ debit: '500', balance: '12,000.00 Dr' })).toMatchObject({ balance: '-12000' });
    expect(await bank({ debit: '500', balance: '12,000.00 Cr' })).toMatchObject({ balance: '12000' });
    expect(await bank({ debit: '500', balance: '12,000.00', drcr: 'Dr' })).toMatchObject({ direction: 'DEBIT', balance: '-12000' });
    expect(await bank({ debit: '500', balance: '-12,000.00' })).toMatchObject({ balance: '-12000' });
  });

  it('stays when only its balance is unclear, and says so', async () => {
    expect(await bank({ debit: '500', balance: '1.2E+12' })).toMatchObject({ amount: '500', balance: null, warnings: [expect.stringContaining('balance')] });
  });
});

describe('a phone number in a call list', () => {
  it('is one number in all its spellings, a sender keeps its name, and a service its short number', () => {
    for (const text of ['9811100001', '09811100001', '919811100001', '+91 98111 00001', "'9811100001", '9811100001.0', '="9811100001"']) expect([text, partyOf(text)]).toEqual([text, { party: '+919811100001' }]);
    expect([partyOf('VM-HDFCBK'), partyOf('AD-SBIINB-S'), partyOf('1930')]).toEqual([{ party: 'SENDER:VM-HDFCBK' }, { party: 'SENDER:AD-SBIINB-S' }, { party: 'SENDER:1930' }]);
  });

  it('that Excel has shortened is refused, and its digits are never made up', () => {
    for (const text of ['9.19877E+11', '9.81E+09']) expect(partyOf(text)).toEqual({ problem: `Excel has shortened this number and its last digits are lost, so ask for the file as it was sent: ${text}` });
    expect(partyOf('98111')).toEqual({ problem: 'The number was not understood: 98111' });
    expect(partyOf('+91981110000')).toEqual({ problem: 'The number was not understood: +91981110000' });
    expect(partyOf('')).toEqual({ problem: 'A number is missing in this row' });
  });
});

describe('a call', () => {
  // Callers over the internet show numbers that nobody has. The call was made all the same.
  it('from a number of another country that cannot exist is kept with that number, and says so', async () => {
    expect(partyOf('+244 005 14122')).toEqual({ party: '+24400514122', note: 'No such number exists in the country of its code. It is kept as the list gives it: +244 005 14122' });
    expect(await call({ a: '+24400514122' })).toMatchObject({ row: { aParty: '+24400514122', bParty: '+919811100002', warnings: [expect.stringContaining('No such number exists')] } });
  });

  const CALL: ColumnMapping = { aParty: 'a', bParty: 'b', callDate: 'day', callTime: 'time', duration: 'dur', imei: 'imei', callType: 'type' };
  const call = async (row: Record<string, string>) => (await every(normaliseCdrRows(one([{ a: '9811100001', b: '9811100002', day: '01-Apr-2024', time: '10:15:00 PM', dur: '', imei: '', type: '', ...row }]), CALL, null)))[0]!;

  it('has a duration as operators write it', () => {
    expect(['42', '42.0', '35 sec', '1m 5s', '01:05', '1:00:05', 'about 5'].map(parseDuration)).toEqual([42, 42, 35, 65, 65, 3605, null]);
  });

  it('has its day and its time from two columns, in Indian time', async () => {
    expect(await call({ dur: '42' })).toMatchObject({ row: { durationSeconds: 42, occurredAtUtc: new Date('2024-04-01T16:45:00Z') } });
  });

  it('is refused alone when its duration is longer than any call, and kept without an IMEI that lost its digits', async () => {
    expect(await call({ dur: '99999999999' })).toMatchObject({ error: 'The duration is longer than any call: 99999999999' });
    expect(await call({ imei: '3.56938E+14' })).toMatchObject({ row: { imei: null, warnings: [expect.stringContaining('shortened the IMEI')] } });
  });
});
