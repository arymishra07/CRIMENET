import { describe, expect, it } from 'bun:test';
import type { PackagedFileChecks } from './export-checks.service.js';
import { checkLines } from './report-checks.js';

const at = '2026-12-22T06:00:00.000Z';
const rule = { id: 'FIN-INVOICE-TOTAL', version: '2' };
const side = (text: string, file: string, page: number | null = 1) => ({ check: 'Amounts compared', text, file, page, at, rule });
const file: PackagedFileChecks = {
  file: 'bill.txt', sha256: 'a', headline: 'Checks do not agree: Does this value agree with the other papers?', notRun: ['Virus scan', 'Signatures in the PDF'],
  clashes: [{
    question: 'Does this value agree with the other papers?', state: 'OPEN', why: 'One of the papers can be wrong.', answer: null,
    sides: [side('The values agree.', 'reply.txt'), side('The values do not agree.', '[A file that is not in this package]', null)],
  }],
  checks: [
    { name: 'Virus scan', state: 'FAILED', says: 'The file could not be scanned.', at: null, rule: null, findingId: null },
    { name: 'Amounts compared', state: 'NO_PROBLEM_FOUND', says: 'The values agree.', at, rule, findingId: 'f1' },
    { name: 'Amounts compared', state: 'PROBLEM', says: 'The values do not agree.', at, rule, findingId: 'f9' },
  ],
};
const lines = (over: Partial<PackagedFileChecks> = {}) => checkLines({ about: 'There is no score.', files: [{ ...file, ...over }] }, new Map([['f1', 3]]));

describe('checks of a file in the report', () => {
  it('put the headline first, then what does not agree with both answers, then every check', () => {
    const text = lines();
    const at_ = (part: string) => text.findIndex((line) => line.includes(part));
    expect(at_('bill.txt: Checks do not agree')).toBeGreaterThan(-1);
    expect([at_('Checks that gave no result: 2 (Virus scan, Signatures in the PDF).'), at_('One answer: Amounts compared: The values agree. reply.txt, page 1 (rule FIN-INVOICE-TOTAL, version 2'), at_('Check: Virus scan: FAILED.')])
      .toEqual([at_('bill.txt: Checks do not agree') + 1, at_('bill.txt: Checks do not agree') + 3, at_('No officer has decided on this yet.') + 1]);
    expect(text.join('\n')).toContain('The values do not agree. [A file that is not in this package] (rule');
    expect(text.join('\n')).toContain('Why they can differ: One of the papers can be wrong.');
  });

  it('point to the result, or say that it is not in this package', () => {
    const text = lines().join('\n');
    expect(text).toContain('The values agree. Result 3 below.');
    expect(text).toContain('The values do not agree. This result is not shown in this package.');
  });

  it('name the officer who decided with both answers in view, and never a score', () => {
    const [clash] = file.clashes;
    const text = lines({ notRun: [], clashes: [{ ...clash!, state: 'ANSWERED', answer: { by: 'Ravi Nair', at, reason: 'The reply is about another bill' } }] }).join('\n');
    expect(text).toContain(`An officer has decided with both answers in view: Ravi Nair, ${at}. Reason: The reply is about another bill`);
    expect(text).toContain('Checks that gave no result: none.');
    expect(text).not.toMatch(/%|\bsafe\b|genuine|authentic|verified/i);
  });
});
