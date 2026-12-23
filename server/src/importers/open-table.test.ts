/** Tables as they come: other separators and letters, letterheads, several sheets, and files that are not what their name says. */
import { afterEach, describe, expect, it, mock } from 'bun:test';
import ExcelJS from 'exceljs';
import * as iconv from 'iconv-lite';
import JSZip from 'jszip';

mock.module('../env.js', () => ({ env: { DOCUMENT_ANALYSIS_SERVICE_URL: 'http://127.0.0.1:9', INTERNAL_SERVICE_KEY: 'test-key' } }));
const { openTable } = await import('./open-table.js');
const { every } = await import('../../test/helpers/table-rows.js');

const cells = async (bytes: Buffer | string, sheet = 0) => (await every((await openTable(Buffer.from(bytes as string))).read(sheet))).map((row) => row.cells);
async function workbook(fill: (book: ExcelJS.Workbook) => void): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  fill(book);
  return Buffer.from(await book.xlsx.writeBuffer());
}
const oneSheet = (fill: (sheet: ExcelJS.Worksheet) => void) => workbook((book) => fill(book.addWorksheet('s')));

describe('a table in a text file', () => {
  it('is cut where its lines are alike, not where most commas stand', async () => {
    expect(await cells('Date;Narration;Amount\n01/04/2026;Rent, April, paid;1,23,456.78\n02/04/2026;Milk, bread;50,00\n')).toEqual([
      ['Date', 'Narration', 'Amount'], ['01/04/2026', 'Rent, April, paid', '1,23,456.78'], ['02/04/2026', 'Milk, bread', '50,00'],
    ]);
    expect((await cells('a\tb\n1,2\t3,4\n'))[1]).toEqual(['1,2', '3,4']);
    expect((await cells('sep=|\na|b\n1|2\n'))).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('keeps the number of the line, and a quotation mark that is never closed spoils one row only', async () => {
    const rows = await every((await openTable(Buffer.from('d,n,a\n1,"two\nlines",5\n\n2,"open,6\n3,x,7\n'))).read(0));
    expect(rows).toEqual([
      { row: 1, cells: ['d', 'n', 'a'] }, { row: 2, cells: ['1', 'two\nlines', '5'] }, { row: 5, cells: ['2', '"open', '6'] }, { row: 6, cells: ['3', 'x', '7'] },
    ]);
  });

  it('is read in the letters it was written in, wherever the first special letter stands', async () => {
    const plain = 'name,amount\n' + 'x,1\n'.repeat(3000);
    for (const encoding of ['utf-8', 'utf-16le', 'utf-16be', 'windows-1252']) {
      const text = `${plain}${encoding === 'windows-1252' ? 'José “Pepe”' : 'रवि शर्मा'},2\n`;
      const rows = await cells(iconv.encode(text, encoding, { addBOM: encoding.startsWith('utf-16') }));
      expect([encoding, rows.at(-1)]).toEqual([encoding, [encoding === 'windows-1252' ? 'José “Pepe”' : 'रवि शर्मा', '2']]);
    }
  });

  it('is cut at every space when all its lines are machine-made that way, with day and time as one value', async () => {
    const list = ['timestamp type src_number dst_number duration', '17-3-2021 0:0:2 MOC +919811100001 +919811100002 11', '17-3-2021 0:0:9 MTC +919811100001 +919811100003 0', '17-3-2021 0:1:4 MOC +919811100001 +919811100004 5'];
    expect(await cells(list.join('\n'))).toEqual([
      ['timestamp', 'type', 'src_number', 'dst_number', 'duration'], ['17-3-2021 0:0:2', 'MOC', '+919811100001', '+919811100002', '11'],
      ['17-3-2021 0:0:9', 'MTC', '+919811100001', '+919811100003', '0'], ['17-3-2021 0:1:4', 'MOC', '+919811100001', '+919811100004', '5'],
    ]);
    expect((await cells('The man took a phone\nand ran to the road\nwhere a car was waiting\n'))[0]).toEqual(['The man took a phone']);
  });

  it('is found when only spaces keep its columns apart', async () => {
    const text = [
      'INVENTED BANK LTD', '', 'Date         Particulars                 Debit      Credit     Balance', '-------------------------------------------------------------------',
      '01/04/2026   UPI PAYMENT TO SHOP          500.00                 9,500.00', '02/04/2026   SALARY FOR MARCH                        20,000.00  29,500.00',
    ].join('\n');
    expect((await cells(text)).slice(1)).toEqual([
      ['Date', 'Particulars', 'Debit', 'Credit', 'Balance'], ['01/04/2026', 'UPI PAYMENT TO SHOP', '500.00', '', '9,500.00'], ['02/04/2026', 'SALARY FOR MARCH', '', '20,000.00', '29,500.00'],
    ]);
  });
});

describe('a workbook', () => {
  it('gives every sheet with its rows, and says which are hidden', async () => {
    const bytes = await workbook((book) => {
      book.addWorksheet('Cover').addRow(['Statement']);
      book.addWorksheet('April').addRows([['Date', 'Amount'], ['01/04/2026', 5]]);
      book.addWorksheet('Old', { state: 'hidden' }).addRow(['x']);
      book.addWorksheet('Empty');
    });
    const table = await openTable(bytes);
    expect(table.sheets).toEqual([
      { name: 'Cover', hidden: false, rows: 1 }, { name: 'April', hidden: false, rows: 2 }, { name: 'Old', hidden: true, rows: 1 }, { name: 'Empty', hidden: false, rows: 0 },
    ]);
    expect(await cells(bytes, 1)).toEqual([['Date', 'Amount'], ['01/04/2026', '5']]);
  });

  it('keeps the date and clock time the sheet shows, and the row number of the sheet', async () => {
    const table = await openTable(await oneSheet((sheet) => {
      sheet.getRow(3).values = ['When', 'Day', 'Time'];
      sheet.getRow(7).values = [new Date(Date.UTC(2026, 0, 5, 14, 30, 15)), new Date(Date.UTC(2026, 0, 5)), new Date(Date.UTC(1899, 11, 30, 9, 5, 0))];
    }));
    expect(await every(table.read(0))).toEqual([{ row: 3, cells: ['When', 'Day', 'Time'] }, { row: 7, cells: ['2026-01-05 14:30:15', '2026-01-05', '09:05:00'] }]);
  });

  it('reads what a formula, styled text and a link say, and marks a formula that was never worked out', async () => {
    const [row] = (await cells(await oneSheet((sheet) => sheet.addRow([
      { formula: '2+3', result: 5 }, { formula: 'A1*2' } as never, { richText: [{ text: 'Ravi ' }, { text: 'Kumar', font: { bold: true } }] }, { text: 'a@b.in', hyperlink: 'mailto:a@b.in' },
    ]))));
    expect(row).toEqual(['5', '#NOT CALCULATED', 'Ravi Kumar', 'a@b.in']);
  });

  it('keeps empty columns, and gives a value joined over rows to each of them', async () => {
    const rows = await cells(await oneSheet((sheet) => {
      sheet.addRows([['Date', '', 'Amount'], ['01/04/2026', '', 1], ['', '', 2]]);
      sheet.mergeCells('A2:A3');
    }));
    expect(rows).toEqual([['Date', '', 'Amount'], ['01/04/2026', '', '1'], ['01/04/2026', '', '2']]);
  });

  it('that is damaged, cut off or empty is refused in a sentence', async () => {
    const bytes = await oneSheet((sheet) => sheet.addRow([1]));
    for (const wrong of [bytes.subarray(0, bytes.length / 2), Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(100)]), Buffer.alloc(0)]) {
      await expect(openTable(wrong)).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/damaged|empty/) });
    }
    const binary = await new JSZip().file('xl/workbook.bin', 'x').generateAsync({ type: 'nodebuffer' });
    await expect(openTable(binary)).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining('.xlsb') });
  });
});

describe('a table that needs a reader of its own', () => {
  const { fetch } = globalThis;
  afterEach(() => { globalThis.fetch = fetch; });
  const old = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(600)]);
  const answer = (body: string, status = 200) => { globalThis.fetch = (async () => new Response(body, { status })) as unknown as typeof fetch; };

  it('is opened by the document service: an old workbook, and a web page named .xls', async () => {
    answer('{"kind":"xls","sheets":[{"name":"Sheet1","hidden":false,"rows":2}],"sha256":"x"}\n[0,1,["Date","Amount"]]\n[0,4,["01/04/2026","5"]]\n');
    for (const bytes of [old, Buffer.from('<html><body><table><tr><td>Date</td></tr></table></body></html>'), Buffer.from('<?xml version="1.0"?><Workbook/>')]) {
      const table = await openTable(bytes);
      expect(table.sheets).toEqual([{ name: 'Sheet1', hidden: false, rows: 2 }]);
      expect(await every(table.read(0))).toEqual([{ row: 1, cells: ['Date', 'Amount'] }, { row: 4, cells: ['01/04/2026', '5'] }]);
    }
  });

  it('passes a refusal on, and says what to do while the service is away', async () => {
    answer(JSON.stringify({ detail: 'The table is locked with a password. Save it without a password and upload it again' }), 422);
    await expect(openTable(old)).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining('locked with a password') });
    answer('down', 502);
    await expect(openTable(old)).rejects.toMatchObject({ statusCode: 503, message: expect.stringContaining('.xlsx or .csv') });
    answer(JSON.stringify({ detail: 'Reading the table took too long' }), 504);
    await expect(openTable(old)).rejects.toMatchObject({ statusCode: 503, message: expect.stringContaining('took too long') });
  });
});
