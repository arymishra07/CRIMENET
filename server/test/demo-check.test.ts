/** The last step of the demo: a wrong answer about unseen papers is never counted as one that was left open. */
import { describe, expect, it } from 'bun:test';
import { check } from '../scripts/demo-review/check.js';
import type { Results } from '../scripts/demo-review/story.js';

const written = { seed: 1, invoice: '8500000', reply: '2500000' };
const stateOf = (outcome: string, reasons: string[], difference?: string) => {
  const results = {
    comparisons: { 'from-seed': { status: 201, message: '', outcome, reasons, difference } }, uploads: {}, lockedFiles: {}, sourcesOpened: 0, sourcesAsked: 0, report: { findings: [] },
  } as unknown as Results;
  return check(results, written).find(({ what }) => what === 'comparison from-seed')!.state;
};

describe('the check of papers made from a seed', () => {
  it('agrees with the outcome and the difference that follow from the two sums', () => expect(stateOf('CONTRADICTED', [], 'INR 60,000.00')).toBe('ok'));

  it('is wrong with the other outcome or another difference', () => {
    expect(stateOf('SUPPORTED', [], 'INR 0.00')).toBe('wrong');
    expect(stateOf('CONTRADICTED', [], 'INR 59,999.00')).toBe('wrong');
  });

  it('is open only when the rule names what it could not read', () => {
    expect(stateOf('INCONCLUSIVE', ['TOTAL_UNKNOWN', 'PAGES_NOT_CERTAIN'])).toBe('open');
    expect(stateOf('INCONCLUSIVE', [])).toBe('wrong');
    expect(stateOf('INCONCLUSIVE', ['TOTAL_UNKNOWN', 'ISSUER_DIFFERENT'])).toBe('wrong');
    expect(stateOf('UNVERIFIED', ['TOTAL_UNKNOWN'])).toBe('wrong');
  });
});
