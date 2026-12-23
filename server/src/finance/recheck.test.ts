/** The answer to an officer who contests a result. All statements are invented. */
import { describe, expect, it } from 'bun:test';
import { recheck, settle, type AppliedBasis, type Original } from './recheck.js';
import { readStatement } from './statement-reader.js';

describe('what an answer says', () => {
  const say = (first: string, says: string, outcome: string, holds: boolean | null) => settle({ first, says, outcome, holds, why: '' } as Parameters<typeof settle>[0]).answer;
  it('agrees when the rule gives what the officer says', () => {
    expect(say('SUPPORTED', 'CONTRADICTED', 'CONTRADICTED', true)).toBe('AGREES_WITH_OFFICER');
    expect(say('SUPPORTED', 'INCONCLUSIVE', 'UNVERIFIED', true)).toBe('AGREES_WITH_OFFICER');
  });
  it('keeps the result when the rule gives the same again', () => {
    expect(say('SUPPORTED', 'CONTRADICTED', 'SUPPORTED', false)).toBe('RESULT_STANDS');
    expect(say('SUPPORTED', 'CONTRADICTED', 'SUPPORTED', true)).toBe('RESULT_STANDS');
    expect(say('INCONCLUSIVE', 'SUPPORTED', 'INCONCLUSIVE', false)).toBe('RESULT_STANDS');
  });
  it('settles nothing when the basis cannot be told, or the rule cannot decide', () => {
    for (const outcome of ['SUPPORTED', 'CONTRADICTED', 'INCONCLUSIVE']) expect(say('SUPPORTED', 'CONTRADICTED', outcome, null)).toBe('CANNOT_BE_SETTLED');
    expect(say('INCONCLUSIVE', 'SUPPORTED', 'INCONCLUSIVE', true)).toBe('CANNOT_BE_SETTLED');
    expect(say('INCONCLUSIVE', 'SUPPORTED', 'CONTRADICTED', true)).toBe('CANNOT_BE_SETTLED');
  });
});

describe('a closing balance that is contested', () => {
  const statement = (id: string, from: string, to: string, opening: string, closing: string, day: string, amount: string): Original => ({
    id, name: `${id}.csv`, sha256Hash: 'a'.repeat(64), detectedMimeType: 'text/csv',
    statement: readStatement(Buffer.from([
      'Account number,1234567', 'Currency,INR', `Period,${from} to ${to}`, `Opening balance,${opening}`, `Closing balance,${closing}`, 'Number of entries,1', '',
      'Date,Narration,Reference No,Withdrawal,Deposit,Balance', `${day},Sale,R${id},,${amount},${closing}`,
    ].join('\n'))),
  });
  const january = statement('jan', '01/01/2026', '31/01/2026', '100.00', '150.00', '10/01/2026', '50.00');
  const march = statement('mar', '01/03/2026', '31/03/2026', '170.00', '180.00', '10/03/2026', '10.00');
  const february = statement('feb', '01/02/2026', '28/02/2026', '150.00', '170.00', '10/02/2026', '20.00');
  const contested = (basis: AppliedBasis, first: 'SUPPORTED' | 'INCONCLUSIVE', says: 'SUPPORTED' | 'CONTRADICTED', files: Original[]) =>
    recheck({ ruleId: 'FIN-STATEMENT-BALANCE', first, says, files, corrections: [], authority: null, basis });

  it('is settled by the statement that was missing', () => {
    const answer = contested({ kind: 'OTHER_FILE', file: february, place: { row: 9 }, authority: null }, 'INCONCLUSIVE', 'SUPPORTED', [january, march]);
    expect(answer).toMatchObject({ answer: 'AGREES_WITH_OFFICER', outcome: 'SUPPORTED', missing: [], operation: 'INR 100.00 + INR 80.00 - INR 0.00 = INR 180.00, and the statement says INR 180.00' });
  });
  it('is not settled by a file of another kind, or a row with nothing in it', () => {
    const pdf = { ...february, statement: undefined, detectedMimeType: 'application/pdf' };
    for (const [file, place] of [[pdf, { page: 1 }], [february, { row: 90 }]] as const) {
      expect(contested({ kind: 'OTHER_FILE', file, place, authority: null }, 'INCONCLUSIVE', 'SUPPORTED', [january, march])).toMatchObject({ answer: 'CANNOT_BE_SETTLED', outcome: 'INCONCLUSIVE' });
    }
  });
  it('stands when the calculation of the officer is right and changes nothing', () => {
    const answer = contested({ kind: 'CALCULATION', calculation: '100 + 60 = 160' }, 'SUPPORTED', 'CONTRADICTED', [january]);
    expect(answer).toMatchObject({ answer: 'RESULT_STANDS', because: expect.stringContaining('The calculation is right') });
    expect(answer.steps.find(({ what }) => what.includes('numbers'))?.found).toContain('60');
  });
});
