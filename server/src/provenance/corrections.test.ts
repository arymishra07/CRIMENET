/** What needs a second officer, and what may count. */
import { describe, expect, it } from 'bun:test';
import type { CorrectionView } from './correction.schemas.js';
import { goesAgainst, secondOf, stateOf } from './corrections.js';

const one = (change: Partial<CorrectionView>) => ({ standing: 'STANDS', secondOfficer: 'NOT_NEEDED', counts: true, ...change }) as CorrectionView;

describe('a decision goes against the result', () => {
  it('when it sets aside an answer of the rule that counts', () => {
    for (const outcome of ['SUPPORTED', 'CONTRADICTED'] as const) {
      expect(goesAgainst('DISMISSED', outcome, null)).toBe(true);
      expect(goesAgainst('DISMISSED', outcome, 'COUNTS')).toBe(true);
      expect(goesAgainst('DISMISSED', outcome, 'WAITING')).toBe(false);
      expect(goesAgainst('ACCEPTED', outcome, null)).toBe(false);
      expect(goesAgainst('NEEDS_MORE', outcome, null)).toBe(false);
    }
  });
  it('and not when the rule decided nothing', () => {
    for (const outcome of ['INCONCLUSIVE', 'UNVERIFIED', 'NOT_APPLICABLE'] as const) expect(goesAgainst('DISMISSED', outcome, null)).toBe(false);
  });
  it('when it accepts what rests on a correction nobody confirmed', () => {
    expect(goesAgainst('ACCEPTED', 'INCONCLUSIVE', 'WAITING')).toBe(true);
    expect(goesAgainst('ACCEPTED', 'SUPPORTED', 'COUNTS')).toBe(false);
  });
});

it('a result counts only when every correction under it does', () => {
  expect(stateOf([])).toBeNull();
  expect(stateOf([one({}), one({})])).toBe('COUNTS');
  expect(stateOf([one({}), one({ counts: false, secondOfficer: 'WAITING' })])).toBe('WAITING');
  expect(stateOf([one({ counts: false, secondOfficer: 'WAITING' }), one({ counts: false, secondOfficer: 'REFUSED' })])).toBe('REFUSED');
  expect(stateOf([one({ counts: false, secondOfficer: 'REFUSED' }), one({ standing: 'WITHDRAWN' })])).toBe('NO_LONGER');
});

it('nobody waits for an answer to something that was followed by something newer', () => {
  expect(secondOf(true, true).secondOfficer).toBe('WAITING');
  expect(secondOf(true, false).secondOfficer).toBe('NOT_ANSWERED');
  expect(secondOf(false, true).secondOfficer).toBe('NOT_NEEDED');
});
