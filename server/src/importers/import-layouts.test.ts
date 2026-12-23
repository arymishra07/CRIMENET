/** Whole imports of tables as banks and operators send them: what the officer is told first, and what is stored then. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import ExcelJS from 'exceljs';
import { importDatabase, newMemory, type ImportMemory } from '../../test/helpers/import-memory.js';
import { workingCopies } from '../../test/helpers/working-copies.js';

let bytes: Buffer;
let memory: ImportMemory;
mock.module('../evidence/copies/working-copy.js', () => workingCopies(() => bytes));
mock.module('../lib/db.js', () => ({ default: importDatabase(() => memory) }));
mock.module('../entity-resolution/known-owners.service.js', () => ({ linkKnownOwners: async () => {} }));
mock.module('../entity-resolution/suggest-matches.service.js', () => ({ suggestMatches: async () => {} }));
const { commitImport, previewImport } = await import('./import.service.js');

const holder = (accountNumber: string) => ({ holderAccount: { accountNumber, ifsc: 'SBIN0009999', bankName: 'State Bank of India' } });
const bank = (text: string) => { bytes = Buffer.from(text); memory.file.sourceType = 'BANK_STATEMENT'; };
const calls = (text: string) => { bytes = Buffer.from(text); memory.file.sourceType = 'CDR'; };

beforeEach(() => { memory = newMemory(); });

const STATEMENT = [
  'INVENTED BANK OF INDIA', 'Account Name :,MR ASHOK EXAMPLE', 'Account Number :,00000012345678901', 'IFS Code :,SBIN0009999', 'Statement from 01/04/2024 to 30/04/2024', '',
  'Txn Date,Value Date,Description,Ref No.,Debit,Credit,Balance',
  '1/4/2024,31/3/2024,UPI/SHOP,\'123,"1,500.00",,"98,500.00"', '02 Apr 2024,02 Apr 2024,SALARY,,,"₹ 20,000.00","1,18,500.00 Cr"', '32/04/2024,,BAD DAY,,5,,', 'Total,,,,"1,500.00","20,000.00",', '***END OF STATEMENT***',
].join('\n');

describe('a statement with a letterhead and closing lines', () => {
  test('is shown with its heading, what stands above it, and why rows are refused', async () => {
    bank(STATEMENT);
    const { table, columns, dates, stats } = await previewImport('ev');
    expect(table).toMatchObject({
      headingRow: 7, rowsAbove: 5, complete: true, sheet: 0,
      details: { accountNumber: '00000012345678901', holderName: 'MR ASHOK EXAMPLE', ifsc: 'SBIN0009999', bankName: 'State Bank of India', from: '01/04/2024', to: '30/04/2024' },
    });
    expect(table.above[0]).toBe('INVENTED BANK OF INDIA');
    expect(columns.map(({ label }) => label)).toEqual(['Txn Date', 'Value Date', 'Description', 'Ref No.', 'Debit', 'Credit', 'Balance']);
    expect(dates).toMatchObject({ order: 'DMY', question: null });
    expect(stats).toMatchObject({ totalRows: 5, validRows: 2, errorRows: 3 });
    expect(stats.errors.map(({ rowNumber, errors }) => [rowNumber, errors[0]])).toEqual([
      [10, 'The date was not understood: 32/04/2024'], [11, 'A line with totals, not a record'], [12, 'A closing remark'],
    ]);
    expect(memory.transactions).toEqual([]);
  });

  test('is doubted when its balances do not follow from its amounts, as when two columns were taken for each other', async () => {
    const rows = ['100.00,,900.00', ',50.00,950.00', '25.00,,925.00', ',75.00,1000.00', '10.00,,990.00', '90.00,,900.00', '1.00,,899.00'].map((sums, day) => `1${day + 1}/04/2024,A${day},${sums}`);
    const doubt = async (heading: string, lines = rows) => {
      bank([heading, ...lines].join('\n'));
      return (await previewImport('ev')).stats.warnings;
    };
    expect(await doubt('Date,Narration,Debit,Credit,Balance')).toEqual([]);
    expect(await doubt('Date,Narration,Debit,Credit,Balance', rows.toReversed())).toEqual([]);
    expect(await doubt('Date,Narration,Credit,Debit,Balance')).toEqual([{ rows: 7, warning: expect.stringContaining('The balances do not follow from the amounts') }]);
  });

  test('is stored with the row of the file, and the refused rows are kept with it', async () => {
    bank(STATEMENT);
    const result = await commitImport('ev', undefined, null, 'u', undefined, holder('00000012345678901'));
    expect(result).toMatchObject({ inserted: 2, skipped: 0, refusedRows: 3, otherSheets: [], parts: [{ sheet: '', headingRow: 7, rowsAbove: 5, inserted: 2, refusedRows: 3 }] });
    expect(memory.transactions.map((row) => [row.direction, row.amount.toString(), row.balanceAfter.toString(), row.referenceNo, row.sourceRow, row.occurredAt.toISOString()])).toEqual([
      ['DEBIT', '1500', '98500', '123', 8, '2024-03-31T18:30:00.000Z'], ['CREDIT', '20000', '118500', undefined, 9, '2024-04-01T18:30:00.000Z'],
    ]);
    expect(memory.file.importSummary.errorRows).toHaveLength(3);
  });

  test('all refused rows are counted, also when only the first of them are kept', async () => {
    bank(`Date,Debit\n01/04/2024,5\n${'x,5\n'.repeat(1234)}`);
    const { refusedRows, errorRows, reasons } = await commitImport('ev', undefined, null, 'u', undefined, holder('11112222'));
    expect([refusedRows, errorRows.length, reasons]).toEqual([1234, 200, [{ reason: 'The date was not understood', rows: 1234 }]]);
  });
});

describe('a table whose heading nobody can tell', () => {
  test('is shown so that the officer can choose the row, and is not imported before', async () => {
    bank('When,What,Out\n01/04/2024,SHOP,500\n');
    const { table, stats } = await previewImport('ev');
    expect([table.headingRow, stats.totalRows, table.firstRows[0]]).toEqual([null, 0, { row: 1, cells: ['When', 'What', 'Out'] }]);
    await expect(commitImport('ev', undefined, null, 'u', undefined, holder('11112222'))).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining('Choose the row') });

    const mapping = { date: 'when', narration: 'what', withdrawal: 'out' } as const;
    expect((await previewImport('ev', mapping, undefined, undefined, undefined, { headingRow: 1 })).stats).toMatchObject({ validRows: 1, errorRows: 0 });
    expect(await commitImport('ev', mapping, null, 'u', undefined, { ...holder('11112222'), headingRow: 1 })).toMatchObject({ inserted: 1 });
  });

  test('may have none at all', async () => {
    bank('01/04/2024,SHOP,500\n02/04/2024,RENT,700\n');
    const mapping = { date: 'column1', narration: 'column2', withdrawal: 'column3' } as const;
    expect(await commitImport('ev', mapping, null, 'u', undefined, { ...holder('11112222'), headingRow: 0 })).toMatchObject({ inserted: 2, refusedRows: 0 });
  });
});

describe('a workbook with several sheets', () => {
  const HEADING = ['Date', 'Narration', 'Debit', 'Credit'];
  beforeEach(async () => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet('Summary').addRows([['Statement of account'], ['Prepared for the police']]);
    book.addWorksheet('April').addRows([HEADING, ['01/04/2024', 'A', 5, ''], ['02/04/2024', 'B', '', 6], ['bad', 'C', 7, '']]);
    book.addWorksheet('May').addRows([['May 2024'], HEADING, ['01/05/2024', 'D', 8, '']]);
    bytes = Buffer.from(await book.xlsx.writeBuffer());
    memory.file.sourceType = 'BANK_STATEMENT';
  });

  test('begins with the first that has headings, and names the others', async () => {
    const { table } = await previewImport('ev');
    expect([table.sheets.map(({ name, rows }) => [name, rows]), table.sheet, table.headingRow]).toEqual([[['Summary', 2], ['April', 4], ['May', 3]], 1, 1]);
    expect((await previewImport('ev', undefined, undefined, undefined, undefined, { sheet: 2 })).table).toMatchObject({ sheet: 2, headingRow: 2, rowsAbove: 1 });
    await expect(previewImport('ev', undefined, undefined, undefined, undefined, { sheet: 9 })).rejects.toMatchObject({ statusCode: 422 });
  });

  test('is taken in sheet by sheet, none twice', async () => {
    const first = await commitImport('ev', undefined, null, 'u', undefined, holder('11112222'));
    expect(first).toMatchObject({ inserted: 2, refusedRows: 1, otherSheets: ['Summary', 'May'], errorRows: [{ sheet: 'April', rowNumber: 4 }] });
    const second = await commitImport('ev', undefined, null, 'u', undefined, { ...holder('11112222'), sheet: 2 });
    expect(second).toMatchObject({ inserted: 1, otherSheets: ['Summary'], refusedRows: 0, parts: [{ sheet: 'April', inserted: 2, refusedRows: 1, reasons: [{ reason: 'The date was not understood', rows: 1 }] }, { sheet: 'May', inserted: 1, rowsAbove: 1 }] });
    // What April could not give is still there to be looked up, and the sheet nobody has taken is offered next.
    expect(second.errorRows).toMatchObject([{ sheet: 'April', rowNumber: 4 }]);
    expect((await previewImport('ev')).table.sheet).toBe(0);
    expect(memory.transactions.map((row) => [row.sourceSheet, row.sourceRow])).toEqual([['April', 2], ['April', 3], ['May', 3]]);
    // May came in whole: asked for again, it gives what is on record. April had a refused row and may be run once more.
    expect(await commitImport('ev', undefined, null, 'u', undefined, { ...holder('11112222'), sheet: 2 })).toEqual(second);
    const again = await commitImport('ev', undefined, null, 'u', undefined, { ...holder('11112222'), sheet: 1 });
    expect(again).toMatchObject({ inserted: 0, skipped: 2, parts: [{ sheet: 'May' }, { sheet: 'April', inserted: 2, skipped: 0 }] });
    expect(memory.transactions).toHaveLength(3);
  });
});

describe('the order of day and month', () => {
  test('is asked for when the column can only be month first, and holds for every row', async () => {
    bank('Date,Debit\n04/05/2024,5\n04/25/2024,6\n');
    const seen = await previewImport('ev');
    expect(seen.dates).toMatchObject({ order: 'MDY', question: 'MONTH_FIRST', example: '04/25/2024' });
    await expect(commitImport('ev', undefined, null, 'u', undefined, holder('11112222'))).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining('month first') });
    expect(memory.transactions).toEqual([]);

    await commitImport('ev', undefined, null, 'u', undefined, { ...holder('11112222'), dateOrder: 'MDY' });
    expect(memory.transactions.map((row) => row.occurredAt.toISOString().slice(0, 10))).toEqual(['2024-04-04', '2024-04-24']);
  });

  test('that the officer names is used, and a day it cannot give is refused with its reason', async () => {
    bank('Date,Debit\n04/05/2024,5\n04/25/2024,6\n01/02/2099,1\n');
    const { stats } = await previewImport('ev', undefined, undefined, undefined, undefined, { dateOrder: 'DMY' });
    expect(stats.errors.map(({ errors }) => errors[0])).toEqual(['The month would be over 12, read this way: 04/25/2024', 'The date lies in the future: 01/02/2099']);
  });
});

describe('rows that say the same', () => {
  test('of two accounts are two payments, and those taken in before are known again', async () => {
    const text = 'Date,Narration,Debit\n01/04/2024,SMS CHARGES,15\n';
    bank(text);
    await commitImport('ev', undefined, null, 'u', undefined, holder('11112222'));
    memory.file.importSummary = null;
    expect(await commitImport('ev', undefined, null, 'u', undefined, holder('33334444'))).toMatchObject({ inserted: 1, skipped: 0 });
    memory.file.importSummary = null;
    expect(await commitImport('ev', undefined, null, 'u', undefined, holder('33334444'))).toMatchObject({ inserted: 0, skipped: 1 });

    // Stored by an earlier version, whose fingerprint did not name the account.
    const { createHash } = await import('node:crypto');
    const words = createHash('sha256').update(JSON.stringify({ Date: '01/04/2024', Debit: '15', Narration: 'SMS CHARGES' })).digest('hex');
    memory.transactions = [{ ...memory.transactions[0], rawRowHash: words }];
    memory.file.importSummary = null;
    expect(await commitImport('ev', undefined, null, 'u', undefined, holder('11112222'))).toMatchObject({ inserted: 0, skipped: 1 });
  });

  test('are two messages when they stand twice in one list', async () => {
    calls('Calling No,Called No,Date,Time,Call Type\n9800000001,9800000002,01/04/2024,10:15,SMS\n9800000001,9800000002,01/04/2024,10:15,SMS\n');
    expect(await commitImport('ev', undefined, null, 'u')).toMatchObject({ inserted: 2, skipped: 0 });
  });
});

describe('a call list of an operator', () => {
  const LIST = [
    'Invented Telecom,,,,,,', 'CDR of Mobile No 919800000001 from 01-Apr-2024 to 30-Apr-2024,,,,,,', 'Target No,Call Type,B Party No,Date,Time,Dur(s),First CGI ID',
    "'919800000001,OUT,'9811111111,01-Apr-2024,9:05:07 PM,65,404-10-1-1", "'919800000001,IN,09822222222,01/04/2024,22:10:00,10,404-10-1-2",
    "'919800000001,SMSIN,VM-HDFCBK,02.04.2024,08:00:00,0,", "'919800000001,OUT,9.19877E+11,02/04/2024,09:00:00,1,",
  ].join('\n');

  test('with its own phone in every first column is turned the right way round', async () => {
    calls(LIST);
    const seen = await previewImport('ev');
    expect(seen).toMatchObject({ firstNumber: 'SUBSCRIBER', table: { headingRow: 3, details: { phone: '919800000001' } } });
    expect(seen.stats.errors.map(({ rowNumber, errors }) => [rowNumber, errors[0]])).toEqual([[7, expect.stringContaining('Excel has shortened this number')]]);

    expect(await commitImport('ev', undefined, null, 'u')).toMatchObject({ inserted: 3, refusedRows: 1 });
    expect(memory.calls.map((row) => [row.callerPhoneId, row.calleePhoneId, row.direction, row.targetMsisdn, row.occurredAt.toISOString()])).toEqual([
      ['phone:+919800000001', 'phone:+919811111111', 'MO', '+919800000001', '2024-04-01T15:35:07.000Z'],
      ['phone:+919822222222', 'phone:+919800000001', 'MT', '+919800000001', '2024-04-01T16:40:00.000Z'],
      ['phone:SENDER:VM-HDFCBK', 'phone:+919800000001', 'MT', '+919800000001', '2024-04-02T02:30:00.000Z'],
    ]);
  });

  test('can be told otherwise by the officer', async () => {
    calls(LIST);
    await commitImport('ev', undefined, null, 'u', undefined, { firstNumber: 'CALLER' });
    expect(memory.calls[1]).toMatchObject({ callerPhoneId: 'phone:+919800000001', calleePhoneId: 'phone:+919822222222' });
  });
});

describe('a file that cannot be opened', () => {
  test('is refused in a sentence, not as an error of the server', async () => {
    memory.file.sourceType = 'BANK_STATEMENT';
    for (const broken of [Buffer.from('PK\x03\x04 cut off'), Buffer.alloc(0), Buffer.from('\n\n')]) {
      bytes = broken;
      await expect(previewImport('ev')).rejects.toMatchObject({ statusCode: 422 });
    }
  });
});
