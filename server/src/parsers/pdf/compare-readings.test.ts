/** Two readings of the same page. Every name, number and place is made up. */
import { describe, expect, it } from 'bun:test';
import { compareReadings, type PageCheck, type ReadPage } from './compare-readings.js';
import type { ReadWord, Reading } from './placed-text.js';

/** Lines set at 10 points, each letter 5 points wide. */
function reading(lines: string[], { moved = 0, confidence }: { moved?: number; confidence?: Record<string, number> } = {}): Reading {
  const words: ReadWord[] = lines.flatMap((line, row) =>
    [...line.matchAll(/\S+/g)].map((word) => ({
      text: word[0], x0: 40 + 5 * word.index + moved, x1: 40 + 5 * (word.index + word[0].length) + moved, top: 50 + 24 * row + moved, bottom: 60 + 24 * row + moved,
      ...(confidence && { confidence: confidence[word[0]] ?? 0.95 }),
    })));
  return { text: lines.join('\n'), tables: [], words };
}
const page = (file: string[], picture: string[] | null, more: Partial<ReadPage> = {}, options = {}): ReadPage => ({
  page: 1, file: reading(file), picture: picture && reading(picture, { confidence: {}, ...options }), notCompared: null, ...more,
});
const short = (check: PageCheck) => check.values.map((v) => [v.field ?? v.kind, v.status, v.file, v.picture]);
const only = (pages: ReadPage[]) => compareReadings(pages)[0]!;

const INVOICE = ['Invoice R17 of an invented supplier', 'Total 85,000.00 on 05/02/2025', 'Account 00912345678012 mobile 9876501234'];

describe('numbers, dates and sums on any page', () => {
  it('match when the unseen text says what the picture shows', () => {
    expect(only([page(INVOICE, INVOICE)])).toEqual({ notCompared: null, same: 4, values: [] });
  });

  it('are given twice when the text says something else, and neither is replaced', () => {
    const check = only([page(INVOICE.map((line) => line.replace('85,000.00', '25,000.00')), INVOICE)]);
    expect(check.same).toBe(3);
    expect(check.values).toEqual([{ kind: 'amount', status: 'different', file: '25,000.00', picture: '85,000.00', rect: [70, 74, 115, 84] }]);
  });

  it('are different when only the zeros in front are gone', () => {
    const check = only([page(INVOICE, INVOICE.map((line) => line.replace('00912345678012', '912345678012')))]);
    expect(short(check)).toEqual([['account', 'different', '00912345678012', '912345678012']]);
  });

  it('are not called different where the picture is not clear', () => {
    const blurred = INVOICE.map((line) => line.replace('85,000.00', '86,O00.0O'));
    const check = only([page(INVOICE, blurred, {}, { confidence: { '86,O00.0O': 0.3 } })]);
    expect(check.values).toEqual([{ kind: 'amount', status: 'file_only', file: '85,000.00', picture: '86,O00.0O', unclear: true, rect: [70, 74, 115, 84] }]);
    expect(short(only([page(INVOICE, [INVOICE[0]!, 'Total', INVOICE[2]!])]))).toEqual([
      ['amount', 'file_only', '85,000.00', null], ['date', 'file_only', '05/02/2025', null],
    ]);
  });

  it('are said to be in the picture only, under a long header the file has as text', () => {
    const header = 'Office of an invented police station, printed by the computer of the station';
    const check = only([page([header], [header, ...INVOICE])]);
    expect(short(check)).toEqual([
      ['amount', 'picture_only', null, '85,000.00'], ['date', 'picture_only', null, '05/02/2025'],
      ['account', 'picture_only', null, '00912345678012'], ['phone', 'picture_only', null, '9876501234'],
    ]);
  });

  it('match although the text layer sits beside its picture', () => {
    expect(only([page(INVOICE, INVOICE, {}, { moved: 12 })])).toMatchObject({ same: 4, values: [] });
  });

  it('say when words of the page come from its picture', () => {
    expect(only([page(INVOICE, INVOICE, { fromPicture: true })])).toEqual({ notCompared: null, fromPicture: true, same: 4, values: [] });
    expect(only([page([], INVOICE, { notCompared: 'no_text', fromPicture: true })])).toMatchObject({ notCompared: 'no_text', fromPicture: true });
  });

  it('are not judged on a page nobody compared', () => {
    for (const notCompared of ['time', 'failed', 'no_reader'] as const) {
      expect(only([page(INVOICE, null, { notCompared })])).toEqual({ notCompared, same: 0, values: [] });
    }
  });
});

const FIR = [
  'N.C.R.B (एन.सी.आर.बी)', 'FIRST INFORMATION REPORT',
  '1. District/Unit (जिला/इकाई): काल्पनिकनगर P.S. (थाना): नमूनापुर Year (वर्ष): 2025',
  'FIR No. (प्र.सू.रि. सं.): 0042 Date and Time of FIR (दिनांक और समय): 05/02/2025 18:30',
  '2. S.No. Acts (अधिनियम) Sections (धारा(एँ))', '1 भारतीय न्याय संहिता (बी एन एस), 2023 303(2)',
  '3. (a) Occurrence of offence (अपराध की घटना):', 'Date from: 04/02/2025 Date To: 05/02/2025', 'Time From: 21:00 Time To: 06:00',
  '(b) Information received at P.S. (थाना): Date: 05/02/2025 Time: 18:10', '(c) General Diary Reference: Entry No.: 028',
  '6. Complainant / Informant (शिकायतकर्ता):', '(a) Name (नाम): आशा देवी', "(b) Father's Name: रामदीन", '(j) Phone number: Mobile: 91-9876501234',
  '7. Details of known / suspected / unknown accused',
];
const replaced = (from: string, to: string) => FIR.map((line) => line.replace(from, to));
const field = (check: PageCheck, name: string) => check.values.find((v) => v.field === name);

describe('the fields of the police form', () => {
  it('keep receipt, incident and registration apart, with zeros and Hindi as printed', () => {
    const check = only([page(FIR, FIR)]);
    expect(check.isFir).toBe(true);
    expect(Object.fromEntries(check.values.map((v) => [v.field, v.file]))).toEqual({
      firNumber: '0042', year: '2025', district: 'काल्पनिकनगर', policeStation: 'नमूनापुर',
      registeredAt: '05/02/2025 18:30', receivedAt: '05/02/2025 18:10', occurredFrom: '04/02/2025 21:00', occurredTo: '05/02/2025 06:00',
      diaryEntry: '028', actsAndSections: 'भारतीय न्याय संहिता (बी एन एस), 2023 303(2)',
      informant: 'आशा देवी', informantRelative: 'रामदीन', informantPhone: '91-9876501234',
    });
    expect(check.values.every((v) => v.status === 'same' && v.rect !== null)).toBe(true);
  });

  it('match when the picture reader got only a label wrong', () => {
    const misread = replaced('P.S. (थाना)', '२5.. (थाना)').map((line) => line.replace('Year (वर्ष)', '४2xx (वर्ष)'));
    const check = only([page(FIR, misread)]);
    expect(field(check, 'policeStation')).toMatchObject({ status: 'same', file: 'नमूनापुर' });
    expect(field(check, 'year')).toMatchObject({ status: 'same', file: '2025' });
  });

  it('are different when the picture shows another number, name, section or time', () => {
    for (const [name, from, to] of [
      ['firNumber', '0042', '0043'], ['informant', 'आशा देवी', 'उषा देवी'], ['policeStation', 'नमूनापुर', 'नमूनागढ़'],
      ['registeredAt', '18:30', '13:30'], ['informantPhone', '91-9876501234', '91-9876501284'],
    ] as const) {
      const check = only([page(FIR, replaced(from, to))]);
      expect(check.values.filter((v) => v.status !== 'same').map((v) => v.field)).toEqual([name]);
      expect(field(check, name)!.file).toContain(from);
      expect(field(check, name)!.picture).toContain(to);
    }
    expect(field(only([page(FIR, replaced('303(2)', '305(2)'))]), 'actsAndSections')!.status).toBe('different');
  });

  it('say so when the form gives no section or no number, and nothing is filled in', () => {
    const empty = replaced('1 भारतीय न्याय संहिता (बी एन एस), 2023 303(2)', '').map((line) => line.replace(': 0042', ':'));
    const check = only([page(empty, empty)]);
    expect(field(check, 'actsAndSections')).toBeUndefined();
    expect(field(check, 'firNumber')).toBeUndefined();
  });

  it('do not take the time of the diary entry for a receipt that is left empty', () => {
    const lines = replaced('Date: 05/02/2025 Time: 18:10', 'Date: Time:').map((line) => line.replace('028', '028 Date and Time: 05/02/2025 18:20'));
    expect(field(only([page(lines, lines)]), 'receivedAt')).toBeUndefined();
  });

  it('keep an uncertain date as written, and mark it', () => {
    const open = replaced('Date from: 04/02/2025', 'Date from: XX/02/2025');
    expect(field(only([page(open, open)]), 'occurredFrom')).toMatchObject({ file: 'XX/02/2025 21:00', status: 'same', uncertain: true });
    const impossible = replaced('05/02/2025 18:30', '31/02/2025 18:30');
    expect(field(only([page(impossible, impossible)]), 'registeredAt')).toMatchObject({ file: '31/02/2025 18:30', uncertain: true });
    const about = replaced('Occurrence of offence (अपराध की घटना):', 'Occurrence of offence (अपराध की घटना): लगभग');
    expect(field(only([page(about, about)]), 'occurredFrom')!.uncertain).toBe(true);
    expect(field(only([page(FIR, FIR)]), 'occurredFrom')!.uncertain).toBeUndefined();
  });

  it('come from the picture where the font of the file names no letters', () => {
    const file = FIR.map((line) => line.replace(/[\u0900-\u097f]/g, '\uFFFD'));
    const check = only([page(file, FIR)]);
    expect(field(check, 'policeStation')).toMatchObject({ status: 'picture_only', file: null, picture: 'नमूनापुर' });
    expect(field(check, 'firNumber')).toMatchObject({ status: 'same', file: '0042' });
    expect(check.values.filter((v) => v.status === 'different')).toEqual([]);
  });

  it('come from the picture alone on a scan, and are not compared when time ran out', () => {
    const scan = only([page([], FIR, { notCompared: 'no_text' })]);
    expect(field(scan, 'firNumber')).toMatchObject({ status: 'picture_only', picture: '0042' });
    const late = only([page(FIR, null, { notCompared: 'time' })]);
    expect(new Set(late.values.map((v) => v.status))).toEqual(new Set(['not_compared']));
  });

  it('stay open where the picture reader guessed: a number in them, or most of the words', () => {
    const scan = (sure: (word: string) => number) => {
      const read = page([], FIR, { notCompared: 'no_text' });
      read.picture!.words.forEach((word) => { word.confidence = sure(word.text); });
      return only([read]);
    };
    const number = scan((word) => (word === '0042' ? 0.4 : 0.9));
    expect(field(number, 'firNumber')).toMatchObject({ status: 'picture_only', picture: '0042', unclear: true });
    expect(field(number, 'policeStation')!.unclear).toBeUndefined();
    expect(field(scan(() => 0.5), 'policeStation')).toMatchObject({ status: 'picture_only', unclear: true });
    // One unsure word among the clear ones of a long field does not hold it back.
    expect(field(scan((word) => (word === 'संहिता' ? 0.4 : 0.95)), 'actsAndSections')!.unclear).toBeUndefined();
  });

  it('take no words between the headings for acts and sections when there is no number among them', () => {
    const written = replaced('1 भारतीय न्याय संहिता (बी एन एस), 2023 303(2)', 'as x ae 7) oe');
    expect(field(only([page([], written, { notCompared: 'no_text' })]), 'actsAndSections')).toBeUndefined();
  });
});

/** The layout of a report printed in Uttar Pradesh, made up: its Hindi has no letters in the file, and long labels run into the next column. */
describe('a report whose picture reader stumbles over the labels', () => {
  const SEEN = [
    'N.C.R.B (एन.सी.आर.बी)', 'FIRST INFORMATION REPORT',
    '1. District/Unit (जिला/इकाई): काल्पनिकनगर P.S. (थाना): नमूनापुर Year (वर्ष): 2025',
    'FIR No. (प्र.सू.रि. सं.): 0042 Date and Time of FIR (प्र.सू.रि. की दिनांक', 'और समय): 05/02/2025 18:30 बजे',
    '2. S.No. Acts (अधिनियम) Sections (धारा(एँ))', '(क्र.सं.)', '1 भारतीय न्याय संहिता (बी 303(2)', 'एन एस), 2023',
    '3. (a) Occurrence of offence (अपराध की घटना):', '1 Day (दिन): मंगलवार Date from (दिनांक से): 04/02/2025 Date To (दिनांक', 'तक): 05/02/2025',
    'Time Period (समय Time From (समय से): Time To (समय', 'अवधि): पहर 7 21:00 बजे तक): 06:00 बजे',
    '(b) Information received at P.S. (थाना Date (दिनांक): Time (समय):', 'जहाँ सूचना प्राप्त हुई): 05/02/2025 18:10 बजे',
    '(c) General Diary Reference Entry No. (प्रविष्टि Date and Time', '(रोजनामचा संदर्भ): (दिनांक और', 'सं.): 028', 'समय):', '05/02/2025', '18:20 बजे',
    '4. Type of Information (सूचना का प्रकार): लिखित',
    '6. Complainant / Informant (शिकायतकर्ता / सूचनाकर्ता):', '(a) Name (नाम): आशा देवी', "(b) Husband's Name (पति का नाम): रामदीन",
    '7. Details of known / suspected / unknown accused with full particulars',
  ];
  const change = (lines: string[], swaps: Array<[string, string]>) => lines.map((line) => swaps.reduce((text, [from, to]) => text.replace(from, to), line));
  /** As the picture reader gives it: labels and brackets misread, the names right. */
  const MISREAD: Array<[string, string]> = [
    ['1. District', 'District'], ['P.S. (थाना):', '2.5. (थाना):'], ['3. (a) Occurrence', '() Occurrence'], ['(b) Information', '(b) Intormatlon'], ['(c) General', '(0) General'],
    ['4. Type', 'Type'], ['6. Complainant', 'Complainant'], ['(a) Name', '(8) Name'], ['(b) Husband', '(0) Husband'], ['303(2)', '3032)'],
  ];
  const nameless = SEEN.map((line) => line.replace(/\S*[\u0900-\u097f]\S*/g, (word) => '\uFFFD'.repeat(word.length)));
  const mended = reading(SEEN);

  it('still gives the station, the receipt, the diary entry and the complainant on a scan', () => {
    const check = only([page([], change(SEEN, MISREAD), { notCompared: 'no_text' })]);
    const got = Object.fromEntries(check.values.map((v) => [v.field, v.picture]));
    expect(got).toMatchObject({
      district: 'काल्पनिकनगर', policeStation: 'नमूनापुर', year: '2025', firNumber: '0042', receivedAt: '05/02/2025 18:10', diaryEntry: '028', informant: 'आशा देवी', informantRelative: 'रामदीन',
    });
  });

  it('does not show a section with a lost bracket as read for certain', () => {
    const scan = only([page([], change(SEEN, MISREAD), { notCompared: 'no_text' })]);
    expect(field(scan, 'actsAndSections')).toMatchObject({ unclear: true });
    const right = only([page([], SEEN, { notCompared: 'no_text' })]);
    expect(field(right, 'actsAndSections')!.picture).toContain('303(2)');
    expect(field(right, 'actsAndSections')!.unclear).toBeUndefined();
  });

  it('takes the section the file names where the picture lost only a bracket of it', () => {
    for (const lost of ['3032)', '30312)', '303(2']) {
      const seen = change(SEEN, [...MISREAD.slice(0, -1), ['303(2)', lost]]);
      const acts = field(only([page(nameless, seen, { fromPicture: true, mended })]), 'actsAndSections')!;
      expect(acts).toMatchObject({ status: 'file_only' });
      expect(acts.unclear).toBeUndefined();
      expect(acts.file).toContain('303(2)');
      expect(acts.picture).toContain(lost);
    }
  });

  it('does not take it where the picture shows other digits as well', () => {
    const other = change(SEEN, [...MISREAD.slice(0, -1), ['303(2)', '3094)']]);
    expect(field(only([page(nameless, other, { fromPicture: true, mended })]), 'actsAndSections')).toMatchObject({ unclear: true });
    const another = change(SEEN, [...MISREAD.slice(0, -1), ['303(2)', '309(4)']]);
    expect(field(only([page(nameless, another, { fromPicture: true, mended })]), 'actsAndSections')).toMatchObject({ status: 'different' });
  });

  it('gives what only the picture can say as read from the picture', () => {
    const check = only([page(nameless, change(SEEN, MISREAD), { fromPicture: true, mended })]);
    expect(field(check, 'policeStation')).toMatchObject({ status: 'picture_only', file: null, picture: 'नमूनापुर' });
    expect(field(check, 'informant')).toMatchObject({ status: 'picture_only', picture: 'आशा देवी' });
    expect(field(check, 'firNumber')).toMatchObject({ status: 'same', file: '0042' });
  });

  it('finds a value by the label of the file and reads it from the picture', () => {
    // Not even the shape of the label is left in the picture.
    const lost = change(SEEN, [...MISREAD, ['Complainant / Informant', 'Comp1a!nent 7 lnf0rmant']]);
    const check = only([page(nameless, lost, { fromPicture: true, mended })]);
    expect(field(check, 'informant')).toMatchObject({ status: 'picture_only', picture: 'आशा देवी' });
  });

  it('takes no number of the next item for a diary entry the file has no letters for', () => {
    const file = change(nameless, [['028', '\uFFFD\uFFFD\uFFFD'], ['05/02/2025', '\uFFFD\uFFFD'], ['18:20', '\uFFFD\uFFFD']]).flatMap((line) => (line.startsWith('4. ') ? ['4', line.slice(3)] : [line]));
    const check = only([page(file, change(SEEN, MISREAD), { fromPicture: true, mended })]);
    expect(field(check, 'diaryEntry')).toMatchObject({ status: 'picture_only', file: null, picture: '028' });
  });

  it('is read in the layout of Maharashtra as well', () => {
    const lines = change(SEEN, [
      ['District/Unit (जिला/इकाई): काल्पनिकनगर P.S. (थाना): नमूनापुर', 'District (जिल्हा): लोहमार्ग काल्पनिकनगर P.S. (पोलीस ठाणे): नमूनापुर'], ['Occurrence of offence (अपराध की घटना)', 'Occurrence of गुन्€2(ाची घटना)'],
      ['Complainant / Informant', 'Complainant/ / Informant'], ["(b) Husband's Name (पति का नाम): रामदीन", "(b) Father's/Husband's Name (वडिलांचे/पतीचे नाव):"],
    ]).concat('District (State) (जिल्हा (राज्य)): दूसरानगर');
    const check = only([page([], lines, { notCompared: 'no_text' })]);
    expect(Object.fromEntries(check.values.map((v) => [v.field, v.picture]))).toMatchObject({
      district: 'लोहमार्ग काल्पनिकनगर', policeStation: 'नमूनापुर', year: '2025', informant: 'आशा देवी', occurredFrom: '04/02/2025 21:00', occurredTo: '05/02/2025 06:00',
    });
    expect(field(check, 'informantRelative')).toBeUndefined();
  });

  it('gives no diary entry where the form has none', () => {
    const none = change(SEEN, [['सं.): 028', 'सं.):']]);
    expect(field(only([page(none, none)]), 'diaryEntry')).toBeUndefined();
  });
});

/** Layouts seen on older forms, with made-up numbers: the diary stands above the occurrence and the information received. */
describe('the diary entry of an older form', () => {
  const diaryOf = (...lines: string[]) => {
    const form = ['FIRST INFORMATION REPORT', '(Under Section 154 Cr.P.C.)', '1. District Nomunapur P.S. Kalpnik Year 2017 F.I.R. No. 42', '2. Acts Sections', ...lines,
      '4. Type of Information : Written', '6. Complainant / Informant : (a) Name', '7. Details of known / suspected / unknown accused with full particulars'];
    return field(only([page([], form, { notCompared: 'no_text' })]), 'diaryEntry')?.picture;
  };

  it('is the number behind its label', () => {
    expect(diaryOf('3. (a) General Diary Reference : Entry No........ 118', '(b) Occurrence of Offence Day... Monday')).toBe('118');
  });

  it.each([
    ['of the date below', ['General Diary Reference : Entry No.', '.', '(b) Occurrence of Offence : Day.', '(c) Information Received Date... 17']],
    ['of the station below', ['General Diary Reference : Entry No.', '3 (b)', 'Occurrence of Offence : Day.', '(b)', '(c) lnf0rmatlon Received Date......', 'the Police Station :', '5']],
    ['of the day beside it', ['General Diary Reference Entry No', 'Day Monday of 2017052. 1400 7 118']],
    ['behind a slash', ['General Diary Reference : Entry No...118 / 17', '(b) Occurrence of Offence : Day.']],
    ['of a line nobody can place', ['General Diary Reference ; Entry No.', '=', 'at the station', 'on Time a170 hours', '42']],
  ])('is not a number %s', (_, lines) => {
    expect(diaryOf(...lines)).toBeUndefined();
  });
});

/** Made by document-analysis-service/made_fir.py: a real PDF, read by the service with its real picture reader. */
describe('an invented report read by the service itself', () => {
  it('shows the changed number, the scanned page and everything that agrees', async () => {
    const { pages } = await Bun.file(new URL('../../../test/fixtures/fir-readings.json', import.meta.url)).json();
    const [first, second] = compareReadings(pages.map((p: any) => ({ page: p.pageNumber, file: p.fileReading, picture: p.pictureReading, notCompared: p.notCompared })));
    expect(first!.values.filter((v) => v.status !== 'same').map((v) => [v.field, v.file, v.picture])).toEqual([['firNumber', '0043', '0042']]);
    expect(first!.values).toHaveLength(13);
    expect(short(second!)).toEqual([['amount', 'picture_only', null, '40,000'], ['account', 'picture_only', null, '00912345678012']]);
  });
});
