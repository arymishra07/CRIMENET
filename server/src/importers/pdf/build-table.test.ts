/** Statements that are a PDF with text. Every word stands in a box, as the document service sends it; all names are invented. */
import { describe, expect, it } from 'bun:test';
import type { ReadPage } from '../../parsers/pdf/compare-readings.js';
import type { ReadWord } from '../../parsers/pdf/placed-text.js';
import { tableOfPdf } from './build-table.js';

type Cell = [x: number, text: string] | [right: number, text: string, 'right'];
const LETTER = 5;
const width = (text: string) => text.length * LETTER;

/** Lines from the top; a number is the space left before the next one. */
function words(lines: Array<Cell[] | number>, pitch = 14): ReadWord[] {
  let top = 60;
  return lines.flatMap((line) => {
    if (typeof line === 'number') {
      top += line;
      return [];
    }
    const placed = line.flatMap(([x, text, side]) => {
      let at = side ? x - width(text) : x;
      return text.split(' ').map((word) => {
        const box = { text: word, x0: at, x1: at + width(word), top, bottom: top + 9 };
        at += width(word) + 2.5;
        return box;
      });
    });
    top += pitch;
    return placed;
  });
}
const page = (number: number, lines: Array<Cell[] | number>, tables: ReadPage['file']['tables'] = []): ReadPage => {
  const placed = words(lines);
  return { page: number, file: { text: placed.map(({ text }) => text).join(' '), tables, words: placed }, picture: null, notCompared: null };
};

const HEADING: Cell[] = [[40, 'Date'], [110, 'Narration'], [290, 'Ref No'], [370, 'Withdrawal'], [440, 'Deposit'], [510, 'Balance']];
const row = (day: string, text: string, ref: string, out: string, came: string, left: string): Cell[] => [
  [40, day], [110, text], ...(ref ? [[290, ref] as Cell] : []), ...(out ? [[415, out, 'right'] as Cell] : []), ...(came ? [[480, came, 'right'] as Cell] : []), [555, left, 'right'],
];
const cellsOf = (table: Awaited<ReturnType<typeof tableOfPdf>>) => table!.rows.map(({ page, cells }) => [page, ...cells]);

describe('a statement without lines around its table', () => {
  it('is put together by where the words stand, over all pages, and keeps the page of each row', async () => {
    const table = await tableOfPdf([
      page(1, [
        [[40, 'INVENTED BANK LTD']], [[40, 'Account No: 001122334455']], 10, HEADING,
        row('01/04/2024', 'UPI/PAY TO SHOP', '412345678901', '1,500.00', '', '8,500.00'), [[110, 'AND CO MUMBAI']],
        row('02/04/2024', 'SALARY MARCH', '', '', '20,000.00', '28,500.00'),
      ]),
      page(2, [[[40, 'INVENTED BANK LTD']], 10, HEADING, row('03/04/2024', 'RENT', '55', '9,000.00', '', '19,500.00'), 30, [[40, 'This is a computer generated statement and needs no signature']]]),
    ]);
    expect(table?.fileType).toBe('BANK_STATEMENT');
    expect(cellsOf(table)).toEqual([
      [1, 'INVENTED BANK LTD'], [1, 'Account No: 001122334455'],
      [1, 'Date', 'Narration', 'Ref No', 'Withdrawal', 'Deposit', 'Balance'],
      [1, '01/04/2024', 'UPI/PAY TO SHOP AND CO MUMBAI', '412345678901', '1,500.00', '', '8,500.00'],
      [1, '02/04/2024', 'SALARY MARCH', '', '', '20,000.00', '28,500.00'],
      [2, '03/04/2024', 'RENT', '55', '9,000.00', '', '19,500.00'],
      expect.arrayContaining([2]),
    ]);
  });

  it('keeps the end of a long text out of the amounts when the day is written with the name of the month', async () => {
    const table = await tableOfPdf([page(1, [
      HEADING.filter(([, text]) => text !== 'Ref No'),
      row('01 Apr 2024', 'CARD 4111XX AT A SHOP WITH A LONG NAME TO', '', '1,500.00', '', '8,500.00'),
      row('02 Apr 2024', 'SALARY', '', '', '20,000.00', '28,500.00'),
    ])]);
    expect(cellsOf(table).slice(1)).toEqual([
      [1, '01 Apr 2024', 'CARD 4111XX AT A SHOP WITH A LONG NAME TO', '1,500.00', '', '8,500.00'],
      [1, '02 Apr 2024', 'SALARY', '', '20,000.00', '28,500.00'],
    ]);
  });

  it('keeps the end of a long text out of the amounts when a running number stands before the day', async () => {
    const numbered = (number: string, cells: Cell[]): Cell[] => [[10, number], ...cells];
    const table = await tableOfPdf([page(1, [
      numbered('S No.', HEADING.filter(([, text]) => text !== 'Ref No')),
      numbered('1', row('01/04/2024', 'CARD 4111XX AT A SHOP WITH A LONG NAME 2024', '', '', '1,500.00', '8,500.00')),
      numbered('2', row('02/04/2024', 'RENT', '', '500.00', '', '8,000.00')),
    ])]);
    expect(cellsOf(table).slice(1)).toEqual([
      [1, '1', '01/04/2024', 'CARD 4111XX AT A SHOP WITH A LONG NAME 2024', '', '1,500.00', '8,500.00'],
      [1, '2', '02/04/2024', 'RENT', '500.00', '', '8,000.00'],
    ]);
  });

  it('lets others in when the columns stand elsewhere on every page', async () => {
    const pages = Array.from({ length: 400 }, (_, i) => {
      const aside = (i % 9) * 7;
      const lines = [HEADING, ...Array.from({ length: 30 }, (_, n) => row('01/04/2024', 'UPI/PAY TO A SHOP', String(n + 1), '10.00', '', '90.00'))];
      return page(i + 1, lines.map((cells) => cells.map(([x, ...rest]) => [x + aside, ...rest] as Cell)));
    });
    let last = performance.now();
    let longest = 0;
    const timer = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 5);
    const table = await tableOfPdf(pages);
    clearInterval(timer);
    expect(Math.max(longest, performance.now() - last)).toBeLessThan(1500);
    expect(cellsOf(table).at(-1)).toEqual([400, '01/04/2024', 'UPI/PAY TO A SHOP', '30', '10.00', '', '90.00']);
    expect(table?.rows).toHaveLength(1 + 400 * 30);
  }, 20_000);

  it('gives text above and below the day to its own row when the space between the rows shows it', async () => {
    const table = await tableOfPdf([page(1, [
      HEADING, 6, [[110, 'UPI FIRST LINE']], row('01/04/2024', 'OF ONE', '1', '10.00', '', '90.00'), [[110, 'AND ITS END']],
      8, [[110, 'NEFT FIRST LINE']], row('02/04/2024', 'OF TWO', '2', '20.00', '', '70.00'), [[110, 'AND THE END']],
    ])]);
    expect(cellsOf(table).slice(1).map((cells) => cells[2])).toEqual(['UPI FIRST LINE OF ONE AND ITS END', 'NEFT FIRST LINE OF TWO AND THE END']);
  });

  it('says from which pages nothing was taken', async () => {
    const scan: ReadPage = { page: 2, file: { text: '', tables: [], words: [] }, picture: null, notCompared: 'no_text', fromPicture: true };
    const table = await tableOfPdf([page(1, [HEADING, row('01/04/2024', 'A', '1', '10.00', '', '90.00')]), scan], [1]);
    expect(table?.notes.join(' ')).toContain('Nothing was taken from page 2');
    expect(table?.notes.join(' ')).toContain('On page 1 the text inside the file and the picture of the page differ');
    expect(await tableOfPdf([scan])).toBeNull();
  });

  it('takes the text of a page that has a picture with words as well, and says that the picture was left out', async () => {
    const mixed: ReadPage = { ...page(1, [HEADING, row('01/04/2024', 'A', '1', '10.00', '', '90.00')]), fromPicture: true };
    const table = await tableOfPdf([mixed]);
    expect(cellsOf(table).at(-1)).toEqual([1, '01/04/2024', 'A', '1', '10.00', '', '90.00']);
    expect(table?.notes.join(' ')).toContain('On page 1 there are words in a picture as well');
  });

  it('takes nothing from a page whose letters the file does not name', async () => {
    const nameless = page(2, [row('01/04/2024', 'A', '1', '10.00', '', '90.00')]);
    nameless.file.words.forEach((word) => { word.text = '\ufffd'.repeat(word.text.length); });
    const table = await tableOfPdf([page(1, [HEADING, row('01/04/2024', 'A', '1', '10.00', '', '90.00')]), { ...nameless, fromPicture: true }]);
    expect(cellsOf(table)).toHaveLength(2);
    expect(table?.notes.join(' ')).toContain('Nothing was taken from page 2');
  });
});

describe('a statement with lines around its table', () => {
  it('is taken cell by cell, with the lines above it', async () => {
    const lines = [[[40, 'INVENTED BANK LTD']], [[40, 'Account No: 001122334455']], HEADING, row('01/04/2024', 'UPI/PAY', '1', '10.00', '', '90.00'), [[110, 'SHOP']]] as Cell[][];
    const ruled = [[['Date', 'Narration', 'Ref No', 'Withdrawal', 'Deposit', 'Balance'], ['01/04/2024', 'UPI/PAY\nSHOP', '1', '10.00', null, '90.00']]];
    expect(cellsOf(await tableOfPdf([page(1, lines, ruled)]))).toEqual([
      [1, 'INVENTED BANK LTD'], [1, 'Account No: 001122334455'], [1, 'Date', 'Narration', 'Ref No', 'Withdrawal', 'Deposit', 'Balance'], [1, '01/04/2024', 'UPI/PAY SHOP', '1', '10.00', '', '90.00'],
    ]);
  });
});

describe('other papers', () => {
  it('hold no such table', async () => {
    expect(await tableOfPdf([page(1, [[[40, 'To the Station House Officer']], [[40, 'On 01/04/2024 I paid 500.00 to a man at the market']], [[40, 'Date: 02/04/2024 Place: Pune']]])])).toBeNull();
  });
});
