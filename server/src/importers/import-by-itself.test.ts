/** Tables that are taken in without an officer, and those that wait for one. All numbers and names are invented. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import ExcelJS from 'exceljs';
import { importDatabase, newMemory, type ImportMemory } from '../../test/helpers/import-memory.js';
import { workingCopies } from '../../test/helpers/working-copies.js';

let bytes: Buffer;
let memory: ImportMemory;
let audited: Record<string, any>[] = [];
mock.module('../evidence/copies/working-copy.js', () => workingCopies(() => bytes));
mock.module('../lib/db.js', () => ({ default: importDatabase(() => memory) }));
mock.module('../entity-resolution/known-owners.service.js', () => ({ linkKnownOwners: async () => {} }));
mock.module('../entity-resolution/suggest-matches.service.js', () => ({ suggestMatches: async () => {} }));
mock.module('../audit/audit.service.js', () => ({ audit: { record: async (event: Record<string, any>) => void audited.push(event) } }));
const { importByItself, whyRowsWait } = await import('./import-by-itself.js');

beforeEach(() => { memory = newMemory(); audited = []; });

/** As an operator sends it: a title, the number, an empty line, then the headings in row 7. */
const HEADINGS = ['Target No', 'Call Type', 'TOC', 'B Party No', 'LRN No', 'Date', 'Time', 'Durs', 'First CGI Lat/Long', 'First CGI', 'Last CGI Lat/Long', 'Last CGI', 'Service Type', 'IMEI', 'IMSI', 'Roam Nw'];
const OWN = '9800000301';
const [HOME, TOWN] = [['25.10001/84.20002', '405-54-12345-123456789'], ['28.60001/77.20002', '404-10-0321-987654']] as const;
type Call = [type: string, other: string, day: string, time: string, seconds: number, cell: readonly [string, string], service: string, network: string];
const CALLS: Call[] = [
  ['OUT', '9800000302', '16/09/2023', '09:33:39', 23, HOME, 'Voice', 'AIR UPE'],
  ['IN', '9800000303', '16/09/2023', '21:10:00', 61, HOME, 'Voice', 'AIR UPE'],
  ['SMT', 'AD-TESTCO', '17/09/2023', '10:00:00', 0, HOME, 'SMS', 'AIR UPE'],
  ['SMO', '9800000302', '24/10/2023', '11:00:00', 0, TOWN, 'SMS', 'AIR DL'],
  ['OUT', '9800000304', '25/10/2023', '12:00:00', 5, TOWN, 'Voice', 'AIR DL'],
];
const rowOf = ([type, other, day, time, seconds, [place, cell], service, network]: Call) =>
  [OWN, type, 'Pre', other, '4108', day, time, seconds, place, cell, type === 'OUT' ? place : '', type === 'OUT' ? cell : '---', service, '356000000000210', '405540000000001', network];

async function book(...sheets: Array<[name: string, rows: unknown[][]]>): Promise<Buffer> {
  const file = new ExcelJS.Workbook();
  for (const [name, rows] of sheets) file.addWorksheet(name).addRows(rows);
  return Buffer.from(await file.xlsx.writeBuffer());
}
const letterhead = [['INVENTED TELECOM LIMITED'], [], ['PAN India'], [], [`Call Details of Mobile No ${OWN}`], []];
const list = (calls: Call[]) => [...letterhead, HEADINGS, ...calls.map(rowOf)];

describe('an operator\'s list whose kind nobody named', () => {
  test('is known as a call list and taken in, every row for the phone it belongs to', async () => {
    bytes = await book(['Original', list(CALLS)], ['Counts', [['Calls', 'Number'], [3, OWN]]]);
    expect(await importByItself('ev')).toEqual({ taken: true, rows: 5 });
    expect(memory.file).toMatchObject({ sourceType: 'CDR', suggestedSourceType: 'CDR', processingStatus: 'COMPLETED', importSummary: { byItself: true, inserted: 5, refusedRows: 0, otherSheets: ['Counts'] } });
    expect(new Set(memory.calls.map((call) => call.targetMsisdn))).toEqual(new Set([`+91${OWN}`]));
    expect(memory.calls.map((call) => [call.callType, call.callerPhoneId, call.lac, call.roamingCircle])).toEqual([
      ['VOICE_MO', `phone:+91${OWN}`, '12345', 'AIR UPE'],
      ['VOICE_MT', 'phone:+919800000303', '12345', 'AIR UPE'],
      ['SMS_MT', 'phone:SENDER:AD-TESTCO', '12345', 'AIR UPE'],
      ['SMS_MO', `phone:+91${OWN}`, '0321', 'AIR DL'],
      ['VOICE_MO', `phone:+91${OWN}`, '0321', 'AIR DL'],
    ]);
  });

  test('brings the places of its towers, and leaves a tower that is on record as it is', async () => {
    memory.towers.push({ cellId: TOWN[1], lac: '0321', lat: 1, lng: 1 });
    bytes = await book(['Original', list(CALLS)]);
    await importByItself('ev');
    expect(memory.towers).toEqual([
      { cellId: TOWN[1], lac: '0321', lat: 1, lng: 1 },
      { cellId: HOME[1], lac: '12345', mcc: '405', mnc: '54', lat: 25.10001, lng: 84.20002 },
    ]);
  });

  test('is written to the audit log as work of the program, without any number', async () => {
    bytes = await book(['Original', list(CALLS)]);
    await importByItself('ev');
    expect(audited).toEqual([expect.objectContaining({ action: 'SYSTEM_TASK', actorType: 'SYSTEM', caseId: 'case-1', metadata: { kind: 'CDR', rows: 5, refused: 0 } })]);
    expect(JSON.stringify(audited)).not.toContain(OWN);
  });

  test('is taken in from every sheet with the same headings', async () => {
    bytes = await book(['Sep', list(CALLS.slice(0, 3))], ['Oct', list(CALLS.slice(3))]);
    expect(await importByItself('ev')).toEqual({ taken: true, rows: 5 });
    expect(memory.file.importSummary).toMatchObject({ otherSheets: [], parts: [{ sheet: 'Sep', inserted: 3 }, { sheet: 'Oct', inserted: 2 }] });
  });

  test('is not taken in a second time', async () => {
    bytes = await book(['Original', list(CALLS)]);
    await importByItself('ev');
    const [calls, updates] = [memory.calls.length, memory.updates.length];
    expect(await importByItself('ev')).toEqual({ taken: true, rows: 0 });
    expect([memory.calls.length, memory.updates.length]).toEqual([calls, updates]);
  });
});

describe('a table with something open waits for the officer and says what', () => {
  const why = async (text: string, sourceType: string | null = null) => {
    memory = newMemory({ sourceType });
    bytes = Buffer.from(text);
    const done = await importByItself('ev');
    expect(memory.calls).toEqual([]);
    expect(memory.transactions).toEqual([]);
    expect(memory.file.importSummary).toBeNull();
    return done.taken ? 'taken' : done.why;
  };

  test('neither kind, a heading nobody knows, another kind on record', async () => {
    expect(await why('Item,Colour\nChain,gold\n')).toContain('Neither a call list nor a bank statement');
    expect(await why('Who,When\n9800000301,06/09/2023\n', 'CDR')).toContain('columns were not recognised');
    expect(await why('aparty,bparty,date,time,calltype\n9800000301,9800000302,25/09/2023,10:00:00,OUT\n', 'SOCIAL_MEDIA')).toContain('filed as something other');
  });

  test('days that could be months', async () => {
    expect(await why('aparty,bparty,date,time,calltype\n9800000301,9800000302,06/09/2023,10:00:00,OUT\n')).toContain('Day and month could be the other way round');
    // The same day of three months: a rent or a loan could look like this.
    const monthly = ['05/01', '05/02', '05/03'].map((day) => `9800000301,9800000302,${day}/2023,10:00:00,OUT`);
    expect(await why(['aparty,bparty,date,time,calltype', ...monthly].join('\n'))).toContain('Day and month could be the other way round');
  });

  test('a list that does not say who called', async () => {
    expect(await why('aparty,bparty,date,time\n9800000301,9800000302,25/09/2023,10:00:00\n')).toContain('does not say which calls were made');
  });

  test('a list from another country, whose bare numbers would be read as Indian', async () => {
    const abroad = 'The list seems to come from another country';
    expect(await why('aparty,bparty,date,time,calltype\n6505550101,+12025550102,25/09/2023,10:00:00,IN\n')).toContain(abroad);
    expect(await why('aparty,bparty,date,time,time zone,calltype\n6505550101,7035550102,25/09/2023,10:00:00,UTC+00:00,OUT\n')).toContain(abroad);
  });

  test('many rows that cannot be read', async () => {
    const rows = Array.from({ length: 20 }, (_, at) => `9800000301,${at % 2 ? '9800000302' : '12'},25/09/2023,10:00:${10 + at},OUT`);
    expect(await why(['aparty,bparty,date,time,calltype', ...rows].join('\n'))).toBe('10 of 20 rows cannot be read. Check the columns.');
  });

  test('a statement that does not name its account', async () => {
    expect(await why('Date,Narration,Debit,Credit,Balance\n25/04/2024,SHOP,5.00,,95.00\n')).toContain('does not name its account number');
  });
});

test('an Indian list may name its own time zone', async () => {
  for (const zone of ['IST', 'UTC+05:30', 'Asia/Kolkata']) {
    memory = newMemory();
    bytes = Buffer.from(`aparty,bparty,date,time,time zone,calltype\n9800000301,9800000302,25/09/2023,10:00:00,${zone},OUT\n`);
    expect(await importByItself('ev')).toEqual({ taken: true, rows: 1 });
  }
});

test('three days running are read day first without a question', async () => {
  bytes = Buffer.from(['aparty,bparty,date,time,calltype', ...['06/09', '07/09', '08/09'].map((day) => `9800000301,9800000302,${day}/2023,10:00:00,OUT`)].join('\n'));
  expect(await importByItself('ev')).toEqual({ taken: true, rows: 3 });
  expect(memory.calls.map((call) => call.occurredAt.toISOString().slice(0, 10))).toEqual(['2023-09-06', '2023-09-07', '2023-09-08']);
});

test('a statement that names its account is taken in for it', async () => {
  bytes = Buffer.from(['INVENTED BANK', 'Account Name :,MR ASHOK EXAMPLE', 'Account Number :,00000012345678901', 'IFS Code :,SBIN0009999', '', 'Date,Narration,Debit,Credit,Balance', '25/04/2024,SHOP,5.00,,95.00', '26/04/2024,PAY,,10.00,105.00'].join('\n'));
  expect(await importByItself('ev')).toEqual({ taken: true, rows: 2 });
  expect(memory.accounts[0]).toMatchObject({ accountNumber: '00000012345678901', ifsc: 'SBIN0009999', holderName: 'MR ASHOK EXAMPLE' });
  expect(memory.file).toMatchObject({ sourceType: 'BANK_STATEMENT', importSummary: { byItself: true, inserted: 2 } });
});

test('a waiting table says why, until its rows are in', async () => {
  memory.logs.push({ stage: 'IMPORT', error: 'Say what it holds.' });
  expect(await whyRowsWait({ id: 'ev', importSummary: null })).toBe('The rows of this table wait for an officer. Say what it holds.');
  expect(await whyRowsWait({ id: 'ev', importSummary: { inserted: 3 } })).toBeNull();
  memory.logs.length = 0;
  expect(await whyRowsWait({ id: 'ev', importSummary: null })).toBeNull();
});

test('a failure of the database is not taken for a question to the officer', async () => {
  bytes = await book(['Original', list(CALLS)]);
  const database = importDatabase(() => memory);
  mock.module('../lib/db.js', () => ({ default: { ...database, callRecord: { createMany: async () => { throw new Error('database went away'); } } } }));
  await expect(importByItself('ev')).rejects.toThrow('database went away');
});
