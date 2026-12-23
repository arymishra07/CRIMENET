import { describe, expect, it } from 'bun:test';
import { reconcile } from './statement-balance.rule.js';
import { readStatement } from './statement-reader.js';

interface Paper { from?: string; to?: string; opening?: string; closing?: string; entries?: number | null; account?: string; currency?: string; rows: string[] }
const HEADER = 'Date,Narration,Ref No,Debit,Credit,Balance';
/** November 2026 of an invented account, unless said otherwise. */
const csv = ({ from = '01/11/2026', to = '30/11/2026', opening = '1,00,000.00', closing, entries, account = 'TEST-0001', currency = 'INR', rows }: Paper) => [
  `Account No,${account}`, ...(currency ? [`Currency,${currency}`] : []), `Statement period,${from} to ${to}`, `Opening balance,"${opening}"`, `Closing balance,"${closing}"`,
  ...(entries == null ? [] : [`Number of entries,${entries}`]), '', HEADER, ...rows,
].join('\n');
const read = (paper: Paper) => readStatement(Buffer.from(csv(paper)));
const check = (...papers: Paper[]) => reconcile(papers.map(read));
const codes = (result: ReturnType<typeof check>) => result.reasons.map((reason) => reason.code);

const ROWS = [
  '02/11/2026,NEFT to Delta Paper Works,UTR000000101,"25,000.00",,"75,000.00"',
  '05/11/2026,UPI tea stall,,500.00,,"74,500.00"',
  '05/11/2026,UPI tea stall,,500.00,,"74,000.00"',
  '20/11/2026,Cash deposit,,,"10,000.00","84,000.00"',
];

describe('one statement', () => {
  it('is supported when opening + credits - debits is the closing balance', () => {
    expect(check({ closing: '84,000.00', rows: ROWS })).toMatchObject({
      outcome: 'SUPPORTED', reasons: [], repeated: [], counted: 4,
      arithmetic: { operation: 'INR 1,00,000.00 + INR 10,000.00 - INR 26,000.00 = INR 84,000.00', difference: { minor: '0' } },
    });
  });

  it('is contradicted when every entry it counts is there and the sum is another', () => {
    expect(check({ closing: '90,000.00', entries: 4, rows: ROWS })).toMatchObject({
      outcome: 'CONTRADICTED', reasons: [],
      arithmetic: {
        operation: 'INR 1,00,000.00 + INR 10,000.00 - INR 26,000.00 = INR 84,000.00',
        difference: { minor: '600000', text: 'INR 6,000.00' }, stated: { text: 'INR 90,000.00' },
      },
    });
  });

  it('gives no verdict on a difference that rows left out could explain', () => {
    expect(check({ closing: '90,000.00', rows: ROWS })).toMatchObject({ outcome: 'INCONCLUSIVE', reasons: [{ code: 'COMPLETENESS_NOT_SHOWN' }] });
    expect(check({ closing: '84,000.00', rows: ROWS.toSpliced(1, 1) })).toMatchObject({ outcome: 'INCONCLUSIVE', reasons: [{ code: 'COMPLETENESS_NOT_SHOWN' }], balanceJumps: [{ file: 0, row: 9 }] });
    expect(codes(check({ closing: '84,500.00', entries: 4, rows: ROWS.toSpliced(1, 1) }))).toEqual(['ENTRY_COUNT_DIFFERENT']);
  });

  it('needs the entries to be counted when it has no running balance', () => {
    const bare = ROWS.map((row) => row.replace(/,"[^"]*"$/, ','));
    expect(codes(check({ closing: '84,000.00', rows: bare }))).toEqual(['COMPLETENESS_NOT_SHOWN']);
    expect(check({ closing: '84,000.00', entries: 4, rows: bare })).toMatchObject({ outcome: 'SUPPORTED', counted: 4 });
  });
});

describe('equal rows', () => {
  it('are two entries when the balance moves on, and one when it does not', () => {
    const printedTwice = [...ROWS.slice(0, 3), ROWS[1]!, ROWS[2]!, ROWS[3]!]; // the end of one page again at the top of the next
    expect(check({ closing: '84,000.00', rows: printedTwice })).toMatchObject({
      outcome: 'SUPPORTED', counted: 4, repeated: [{ file: 0, row: 11, sameAs: { file: 0, row: 9 } }, { file: 0, row: 12, sameAs: { file: 0, row: 10 } }],
    });
  });

  it('without a balance are one entry only when they share a bank reference', () => {
    const bare = (row: string) => row.replace(/,"[^"]*"$/, ',');
    const rows = [ROWS[0]!, ROWS[0]!, ROWS[1]!, ROWS[1]!].map(bare);
    expect(check({ closing: '74,000.00', entries: 3, rows })).toMatchObject({ outcome: 'SUPPORTED', counted: 3, repeated: [{ row: 10, sameAs: { row: 9 } }] });
  });
});

describe('several statements', () => {
  const first: Paper = { to: '15/11/2026', closing: '74,000.00', rows: ROWS.slice(0, 3) };
  const second: Paper = { from: '16/11/2026', opening: '74,000.00', closing: '84,000.00', rows: ROWS.slice(3) };
  const overlapping: Paper = { from: '05/11/2026', opening: '75,000.00', closing: '84,000.00', rows: ROWS.slice(1) };

  it('are added up when one follows the other, in whatever order they are given', () => {
    for (const papers of [[first, second], [second, first]]) {
      expect(check(...papers)).toMatchObject({ outcome: 'SUPPORTED', counted: 4, arithmetic: { operation: 'INR 1,00,000.00 + INR 10,000.00 - INR 26,000.00 = INR 84,000.00' } });
    }
  });

  it('count the entries of days that both cover once', () => {
    const result = check(first, overlapping);
    expect(result).toMatchObject({ outcome: 'SUPPORTED', counted: 4 });
    expect(result.repeated).toEqual([{ file: 1, row: 8, sameAs: { file: 0, row: 9 } }, { file: 1, row: 9, sameAs: { file: 0, row: 10 } }]);
    expect(check(first, first)).toMatchObject({ outcome: 'SUPPORTED', counted: 3 });
  });

  it('give no verdict when they do not cover one period of one account', () => {
    const cases: Array<[Paper, string[]]> = [
      [{ ...second, from: '18/11/2026' }, ['PERIOD_GAP']],
      [{ ...second, account: 'TEST-0002' }, ['ACCOUNT_DIFFERENT']],
      [{ ...second, currency: 'USD' }, ['CURRENCY_DIFFERENT']],
      [{ ...second, opening: '73,000.00', closing: '83,000.00', rows: [ROWS[3]!.replace('84,000', '83,000')] }, ['STATEMENTS_DO_NOT_CONNECT']],
      [{ ...overlapping, opening: '75,000.00', closing: '84,500.00', rows: [ROWS[1]!, ROWS[3]!.replace('84,000', '84,500')] }, ['OVERLAP_DIFFERENT']],
    ];
    for (const [paper, expected] of cases) {
      const result = check(first, paper);
      expect(codes(result)).toEqual(expected);
      expect(result.outcome).toBe('INCONCLUSIVE');
    }
  });
});

describe('a statement that lacks something', () => {
  const full: Paper = { closing: '84,000.00', entries: 4, rows: ROWS };
  const text = csv(full);
  const cases: Array<[string, string, string]> = [
    ['the opening balance', text.replace(/Opening balance.*\n/, ''), 'OPENING_UNKNOWN'],
    ['the closing balance', text.replace(/Closing balance.*\n/, ''), 'CLOSING_UNKNOWN'],
    ['the period', text.replace(/Statement period.*\n/, ''), 'PERIOD_UNKNOWN'],
    ['the currency', text.replace(/Currency.*\n/, ''), 'CURRENCY_UNKNOWN'],
    ['the account', text.replace(/Account.*\n/, ''), 'ACCOUNT_UNKNOWN'],
    ['a readable amount', text.replace('500.00', '5OO.00'), 'ROWS_UNREADABLE'],
    ['a direction: both columns are filled', text.replace('500.00,,', '500.00,500.00,'), 'ROWS_UNREADABLE'],
    ['entries inside its period', text.replace('20/11/2026', '20/12/2026'), 'ENTRY_OUTSIDE_PERIOD'],
    ['a table', 'Account No,TEST-0001\nhello,there', 'NO_TABLE'],
  ];
  for (const [name, changed, code] of cases) {
    it(`${name} is inconclusive`, () => {
      const result = reconcile([readStatement(Buffer.from(changed))]);
      expect(codes(result)).toContain(code);
      expect(result.outcome).toBe('INCONCLUSIVE');
    });
  }
});

describe('other ways of writing a statement', () => {
  it('reads one amount column with credit and debit marks, a table with its own opening and closing rows, and overdrawn balances', () => {
    const text = [
      'Account No: TEST-0001', 'Period: 01/11/2026 to 30/11/2026', 'Txn Date,Particulars,Amount (INR),Balance (INR)', '01/11/2026,Opening Balance,,"1,000.00 CR"',
      '02/11/2026,Rent,"1,500.00 DR",500.00 DR', '03/11/2026,Salary,"2,000.00 CR","1,500.00 CR"', '30/11/2026,Closing Balance,,"1,500.00 CR"',
    ].join('\n');
    expect(reconcile([readStatement(Buffer.from(text))])).toMatchObject({
      outcome: 'SUPPORTED', counted: 2, arithmetic: { operation: 'INR 1,000.00 + INR 2,000.00 - INR 1,500.00 = INR 1,500.00' },
    });
  });

  it('passes over small print and long descriptions, but not over a sum without a date', () => {
    const rows = [ROWS[0]!, ',continued on the next line', ...ROWS.slice(1), 'This is a printed statement'];
    expect(check({ closing: '84,000.00', rows })).toMatchObject({ outcome: 'SUPPORTED', counted: 4 });
    expect(check({ closing: '84,000.00', rows: [...ROWS, ',Fee,,10.00,,"83,990.00"'] }).reasons).toMatchObject([{ code: 'ROWS_UNREADABLE' }]);
  });

  it('an amount without a direction is not guessed', () => {
    const text = ['Period: 01/11/2026 to 30/11/2026', 'Date,Narration,Amount', '02/11/2026,Rent,500.00'].join('\n');
    expect(readStatement(Buffer.from(text)).unreadableRows).toEqual([3]);
  });
});

describe('statements of other banks', () => {
  const read = (...lines: string[]) => readStatement(Buffer.from(lines.join('\n')));
  const HEAD = ['Account No,TEST-0001', 'Currency,INR', 'Period,01/11/2026 to 30/11/2026', 'Opening balance,"1,00,000.00"', 'Closing balance,"84,000.00"', HEADER];

  it('may put the newest entry first', () => {
    const newestFirst = [...ROWS].reverse();
    expect(reconcile([read(...HEAD, ...newestFirst)])).toMatchObject({ outcome: 'SUPPORTED', counted: 4, repeated: [], balanceJumps: [] });
    // One entry left out: the balance shows it, in this order too.
    expect(reconcile([read(...HEAD, ...newestFirst.toSpliced(1, 1))])).toMatchObject({ outcome: 'INCONCLUSIVE', reasons: [{ code: 'COMPLETENESS_NOT_SHOWN' }], balanceJumps: [{ row: 7 }] });
    // The end of one page printed again on the next.
    expect(reconcile([read(...HEAD, newestFirst[0]!, newestFirst[1]!, newestFirst[2]!, newestFirst[1]!, newestFirst[2]!, newestFirst[3]!)])).toMatchObject({ outcome: 'SUPPORTED', counted: 4 });
    expect(reconcile([read(...HEAD.with(4, 'Closing balance,"90,000.00"'), 'Number of entries,4', ...newestFirst)])).toMatchObject({ outcome: 'CONTRADICTED', arithmetic: { difference: { minor: '600000' } } });
  });

  it('all of one day are ordered by their balances, and by nothing when these fit neither way', () => {
    const head = ['Account No,TEST-0001', 'Currency,INR', 'Period,05/11/2026 to 05/11/2026', 'Opening balance,"1,000.00"', 'Closing balance,850.00', HEADER];
    const [first, second] = ['05/11/2026,Milk,,100.00,,900.00', '05/11/2026,Bread,,50.00,,850.00'];
    for (const rows of [[first, second], [second, first]]) expect(reconcile([read(...head, ...rows)])).toMatchObject({ outcome: 'SUPPORTED', counted: 2, balanceJumps: [] });
    expect(reconcile([read(...head, first, '05/11/2026,Tea,,70.00,,850.00')])).toMatchObject({ outcome: 'INCONCLUSIVE' });
  });

  it('may mark overdrawn balances, behind the sum or in a column of their own', () => {
    const marks = [
      'A/c No : TEST-0001', 'Currency : INR', 'Statement From,01-Sep-26,To,30-Sep-26', 'Opening Balance :,2000.00 Dr', 'Closing Balance :,1000.00 Cr',
      'Tran Date,Value Date,Particulars,Chq No,Withdrawal Amt.,Deposit Amt.,Balance', '04-Sep-26,06-Sep-26,Cash,,,4500.00,2500.00 Cr', '11-Sep-26,11-Sep-26,Cheque,004411,1500.00,,1000.00 Cr',
    ];
    expect(reconcile([read(...marks)])).toMatchObject({ outcome: 'SUPPORTED', counted: 2 });
    expect(read(...marks).entries.map(({ date, reference }) => [date, reference])).toEqual([['2026-09-04', ''], ['2026-09-11', '004411']]);

    const column = [
      'Account No,TEST-0001', 'Currency,INR', 'Period,01/11/2026 to 30/11/2026', 'Opening balance,500.00 Cr', 'Closing balance,"1,000.00 Dr"',
      'Date,Narration,Debit,Credit,Balance,Dr/Cr', '02/11/2026,Rent,"1,700.00",,"1,200.00",Dr', '03/11/2026,Cash,,200.00,"1,000.00",Dr',
    ];
    expect(reconcile([read(...column)])).toMatchObject({ outcome: 'SUPPORTED', counted: 2, balanceJumps: [] });
    // A mark that cannot be read makes the row unreadable: the balance could be either.
    expect(read(...column.with(6, '02/11/2026,Rent,"1,700.00",,"1,200.00",?')).unreadableRows).toEqual([7]);
  });

  it('may name its columns, its period and its balances in other words', () => {
    const other = [
      'Account Number : TEST-0001,Branch : Kalpanik Nagar', 'Currency : Indian Rupees', 'From Date : 01/09/2026,To Date : 30/09/2026', 'Opening Balance as on 01/09/2026 : 2000.00', 'Closing balance as on 30/09/2026 : 1000.00',
      'S No.,Txn Date,Transaction Remarks,Ref No./Cheque No.,Withdrawals,Deposits,Running Balance', '1,04-09-2026 10:22:41,To cash,,500.00,,1500.00', '2,11-09-2026 16:05,From savings,004411,500.00,,1000.00',
    ];
    expect(reconcile([read(...other)])).toMatchObject({ outcome: 'SUPPORTED', counted: 2, balanceJumps: [] });
    expect(read(...other)).toMatchObject({ account: 'TEST0001', from: '2026-09-01', to: '2026-09-30', entries: [{ narration: 'To cash' }, { narration: 'From savings', reference: '004411' }] });
    expect(read('Statement period : 01/09/2026-30/09/2026', ...other.slice(5))).toMatchObject({ from: '2026-09-01', to: '2026-09-30' });
    expect(read('Statement period : 2026-09-01 to 2026-09-30', ...other.slice(5))).toMatchObject({ from: '2026-09-01', to: '2026-09-30' });
  });

  const summary = (...below: string[]) => read(
    'Account No,TEST-0001', 'Currency,INR', 'Statement of account for the period 01/08/2026 to 31/08/2026', 'Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance',
    '05/08/26,UPI-INVENTED SHOP,0000611,05/08/26,"1,200.00",,"8,800.00"', '19/08/26,SALARY,0000732,19/08/26,,"30,000.00","38,800.00"', '', ...below,
  );
  it('may give the balances and the number of entries in a table below', () => {
    const labels = 'Opening Balance,Dr Count,Cr Count,Debits,Credits,Closing Bal';
    expect(reconcile([summary('STATEMENT SUMMARY :-', labels, '"10,000.00",1,1,"1,200.00","30,000.00","38,800.00"')])).toMatchObject({ outcome: 'SUPPORTED', counted: 2 });
    expect(reconcile([summary('Summary', labels, '"10,000.00",1,1,"1,200.00","30,000.00","39,800.00"')])).toMatchObject({ outcome: 'CONTRADICTED', arithmetic: { difference: { minor: '100000' } } });
    // One more debit than was read.
    expect(codes(reconcile([summary('Summary', labels, '"10,000.00",2,1,"1,200.00","30,000.00","38,800.00"')]))).toEqual(['ENTRY_COUNT_DIFFERENT']);
    expect(reconcile([summary('Opening Balance :,"10,000.00"', 'Closing Balance :,"38,800.00"')])).toMatchObject({ outcome: 'SUPPORTED', counted: 2 });
  });

  it('may state sums of debits and credits, which have to be those that were read', () => {
    const totals = ['Opening Balance,Total Debits,Total Credits,Closing Balance', '"10,000.00","1,200.00","31,000.00","38,800.00"'];
    expect(codes(reconcile([summary('Summary', ...totals)]))).toEqual(['COMPLETENESS_SUMS']);
    expect(reconcile([summary('Summary', totals[0]!, totals[1]!.replace('31,000', '30,000'))])).toMatchObject({ outcome: 'SUPPORTED' });
  });

  it('may print a reversal as a negative debit, where the balance shows the direction', () => {
    const reversal = (row: string) => read(
      'Account No,TEST-0001', 'Currency,INR', 'Period,01/07/2026 to 31/07/2026', 'Opening Balance,1000.00', 'Closing Balance,1000.00', 'Number of entries,2', HEADER,
      '06/07/2026,Failed payment,000000501,250.00,,750.00', row,
    );
    expect(reconcile([reversal('06/07/2026,Reversal of failed payment,000000501,-250.00,,1000.00')])).toMatchObject({ outcome: 'SUPPORTED', counted: 2 });
    expect(reversal('06/07/2026,Reversal,000000501,(250.00),,1000.00').entries.map(({ minor }) => minor)).toEqual([-25000n, 25000n]);
    // Here the minus only repeats what the column says.
    expect(reversal('07/07/2026,Another payment,000000502,-250.00,,500.00').entries.map(({ minor }) => minor)).toEqual([-25000n, -25000n]);
    // Without a balance, or with one that fits neither, nobody can say.
    for (const row of ['06/07/2026,Reversal,000000501,-250.00,,', '06/07/2026,Reversal,000000501,-250.00,,990.00']) {
      expect(reversal(row).unreadableRows).toEqual([9]);
      expect(codes(reconcile([reversal(row)]))).toContain('ROWS_UNREADABLE');
    }
    expect(reconcile([read(
      'Account No,TEST-0001', 'Currency,INR', 'Period,01/07/2026 to 31/07/2026', 'Opening Balance,1000.00', 'Closing Balance,1000.00', HEADER,
      '08/07/2026,Reversal,000000501,-250.00,,1000.00', '06/07/2026,Failed payment,000000501,250.00,,750.00',
    )])).toMatchObject({ outcome: 'SUPPORTED', counted: 2 });
  });
});

it('for any entries, the sum is exact whatever their order and number', () => {
  let state = 7n;
  const next = (below: bigint) => {
    state = (state * 6364136223846793005n + 1442695040888963407n) % (1n << 64n);
    return (state >> 20n) % below;
  };
  for (let round = 0; round < 60; round++) {
    let balance = next(10n ** 11n);
    const opening = balance;
    const text = (minor: bigint) => `${minor < 0n ? '-' : ''}${(minor < 0n ? -minor : minor) / 100n}.${String((minor < 0n ? -minor : minor) % 100n).padStart(2, '0')}`;
    const rows = Array.from({ length: Number(next(40n)) + 1 }, (_, i) => {
      const amount = next(10n ** 9n) + 1n;
      const credit = next(2n) === 1n;
      balance += credit ? amount : -amount;
      return `${String(1 + Math.floor(i / 2)).padStart(2, '0')}/11/2026,Entry,,${credit ? '' : text(amount)},${credit ? text(amount) : ''},${text(balance)}`;
    });
    const paper = { opening: text(opening), closing: text(balance), rows };
    expect(check(paper)).toMatchObject({ outcome: 'SUPPORTED', counted: rows.length });
    expect(check({ ...paper, closing: text(balance + 1n), entries: rows.length })).toMatchObject({ outcome: 'CONTRADICTED', arithmetic: { difference: { minor: '1' } } });
  }
});
