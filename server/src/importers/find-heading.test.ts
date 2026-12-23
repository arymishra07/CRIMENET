/** Where the headings stand in the layouts of banks and operators. All names and numbers are invented. */
import { describe, expect, it } from 'bun:test';
import { detailsOf } from './above-table.js';
import { findHeading, headingAgain, headingIn, labelsOf } from './find-heading.js';
import { loadBuiltinProfiles, matchProfile } from './header.js';
import type { TableRow } from './table.js';

const [cdr, bank] = await loadBuiltinProfiles();
const rows = (...lines: string[][]): TableRow[] => lines.map((cells, at) => ({ row: at + 1, cells }));

const LETTERHEAD = [
  ['INVENTED BANK OF INDIA'], ['Account Name', ':', 'MR ASHOK EXAMPLE'], ['Account Number', ':', '00000012345678901'], ['IFS Code', ':', 'SBIN0009999'],
  ['Statement from 1 Apr 2024 to 30 Jun 2024'], ['Date of statement', '05/07/2024'],
];

describe('the row with the headings', () => {
  it('is found below a letterhead, for the words each bank prints', () => {
    for (const heading of [
      ['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', '        Debit', 'Credit', 'Balance'],
      ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
      ['S No.', 'Value Date', 'Transaction Date', 'Cheque Number', 'Transaction Remarks', 'Withdrawal Amount (INR )', 'Deposit Amount (INR )', 'Balance (INR )'],
      ['Tran Date', 'CHQNO', 'PARTICULARS', 'DR', 'CR', 'BAL', 'SOL'],
      ['Sl. No.', 'Transaction Date', 'Description', 'Chq / Ref No.', 'Amount', 'Dr / Cr', 'Balance'],
      ['दिनांक', 'विवरण', 'निकासी', 'जमा', 'शेष'],
    ]) {
      const day = heading.map((name) => (/date|dt|दिनांक/i.test(name) ? '01/04/2024' : '5'));
      expect(findHeading(rows(...LETTERHEAD, heading, day), bank!)?.row).toBe(LETTERHEAD.length + 1);
    }
  });

  it('is found in the lists of operators, and with nothing above it', () => {
    for (const heading of [
      ['Target No', 'Call Type', 'TOC', 'B Party No', 'LRN No', 'Date', 'Time', 'Dur(s)', 'First CGI', 'IMEI', 'IMSI', 'Roam Nw'],
      ['Calling Party Telephone Number', 'Called Party Telephone Number', 'Call Forwarding', 'Call Date', 'Call Time', 'Call Duration'],
      ['A PARTY', 'B PARTY', 'DATE', 'TIME', 'DURATION', 'CELL ID', 'SMS TYPE'],
    ]) {
      const call = heading.map((name) => (/date/i.test(name) ? '01-Apr-2024' : '9800000001'));
      expect(findHeading(rows(heading, call), cdr!)?.row).toBe(1);
    }
  });

  it('is not joined with a line of the letterhead that stands right above it', () => {
    const heading = ['Date', 'Narration', 'Debit', 'Credit', 'Balance'];
    const found = findHeading(rows(...LETTERHEAD.slice(0, 3), ['IFS Code :', 'SBIN0009999'], heading, ['25/04/2024', 'SHOP', '5.00', '', '95.00']), bank!);
    expect(found).toMatchObject({ row: 5 });
  });

  it('can be printed over two rows', () => {
    const found = findHeading(rows(['Date', 'Details', 'Amount', '', 'Balance'], ['', '', 'Debit', 'Credit', ''], ['01/04/2024', 'x', '5', '', '10']), bank!);
    expect(found).toMatchObject({ row: 1, lastRow: 2 });
    expect(found!.labels.slice(0, 2)).toEqual(['Date', 'Details']);
  });

  it('is not made up: the officer names it, or says that there is none', () => {
    const plain = rows(['01/04/2024', 'SHOP', '500'], ['02/04/2024', 'RENT', '700']);
    expect(findHeading(plain, bank!)).toBeNull();
    expect(headingIn(plain, 0, bank!)).toMatchObject({ row: 0, labels: ['Column 1', 'Column 2', 'Column 3'] });
    expect(headingIn(plain, 9, bank!)).toBeNull();
    expect(headingIn(rows(['When', 'What'], ['1', '2']), 1, bank!)?.labels).toEqual(['When', 'What']);
  });

  it('is known again at the top of the next page', () => {
    const again = headingAgain({ row: 3, lastRow: 3, labels: ['Date', 'Narration', 'Debit', 'Credit'], written: [] });
    expect(again(['DATE', 'NARRATION', 'DEBIT', 'CREDIT'])).toBe(true);
    expect(again(['01/04/2024', 'Debit card', '5', ''])).toBe(false);
  });
});

describe('the names of the columns', () => {
  it('are kept in every script, and none covers another', () => {
    expect(labelsOf(['राशि', 'நாள்', 'Amount', 'amount', ''])).toEqual(['राशि', 'நாள்', 'Amount', 'amount (2)', 'Column 5']);
  });

  it('put the day of the transaction before the value date, wherever they stand', async () => {
    for (const headings of [['Value Date', 'Txn Date', 'Amount'], ['Txn Date', 'Value Date', 'Amount']]) {
      expect((await matchProfile(headings, [], 'BANK_STATEMENT')).suggestedMapping.date).toBe('txndate');
    }
    expect((await matchProfile(['Value Date', 'Amount'], [], 'BANK_STATEMENT')).suggestedMapping.date).toBe('valuedate');
  });
});

describe('what stands above the table', () => {
  it('names the account, the holder, the bank and the period', () => {
    expect(detailsOf(rows(...LETTERHEAD), 'BANK_STATEMENT')).toEqual({
      accountNumber: '00000012345678901', holderName: 'MR ASHOK EXAMPLE', ifsc: 'SBIN0009999', bankName: 'State Bank of India', from: '1 Apr 2024', to: '30 Jun 2024',
    });
  });

  it('gives no account when most of its digits are hidden', () => {
    expect(detailsOf(rows(['Account No: XXXXXXXX4321']), 'BANK_STATEMENT').accountNumber).toBeUndefined();
  });

  it('names the phone of a call list', () => {
    expect(detailsOf(rows(['CDR for MSISDN 919800000001 from 01/04/2024 to 30/04/2024']), 'CDR')).toMatchObject({ phone: '919800000001', from: '01/04/2024', to: '30/04/2024' });
  });
});
