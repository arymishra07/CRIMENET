import { describe, expect, it } from 'bun:test';
import type { ManifestFinding } from './export-findings.service.js';
import { findingLines, printable } from './report-findings.js';

const finding: ManifestFinding = {
  id: 'f1', title: 'Total of invoice R17, revision 2, Delta Paper Works', outcome: 'CONTRADICTED', ruleId: 'FIN-INVOICE-TOTAL', ruleVersion: '1',
  comparedAt: '2026-12-22T06:00:00.000Z', replaced: false, sourcesReplaced: false, calculation: 'INR 85,000.00 - INR 25,000.00 = INR 60,000.00', fir: null, missing: ['The revision was not found.'],
  basis: 'AS_READ', asRead: null, corrections: [], correctionState: null, decisionInForce: 1, contests: [],
  sources: [{ role: 'SUBJECT', what: 'invoice_total', value: 'INR 85,000.00', file: 'r17.pdf', sha256: 'a', place: 'page 2' }],
  conflicts: [{ what: 'Sum', values: [{ value: 'INR 85,000.00', file: 'r17.pdf', place: 'page 2' }, { value: 'INR 25,000.00', file: 'reply.pdf', place: 'page 1' }] }],
  origin: { state: 'AUTHENTICATED', method: 'officer-statement', statement: 'Called the number in the register', recordedBy: 'Ravi Nair', recordedAt: '2026-12-22T05:00:00.000Z' },
  decisions: [{ decision: 'DISMISSED', reason: 'Agreed later', by: 'Ravi Nair', at: '2026-12-22T07:00:00.000Z', secondOfficer: 'NOT_NEEDED', answer: null }], nextStep: 'An officer has decided.',
};

describe('results of checks in the report', () => {
  it('give the outcome, the rule, the places, what is missing and the decision, each on its own', () => {
    const text = findingLines({ findings: [finding], findingsLeftOut: 0, failedChecks: [] }).join('\n');
    expect(text).toContain('Result of the rule: CONTRADICTED');
    expect(text).toContain('FIN-INVOICE-TOTAL, version 1');
    expect(text).toContain('INR 85,000.00, r17.pdf, page 2');
    expect(text).toContain('Missing or different: The revision was not found.');
    expect(text).toContain('Does not agree: Sum: INR 85,000.00 (r17.pdf, page 2) / INR 25,000.00 (reply.pdf, page 1)');
    expect(text).toContain('Origin of the other paper, as an officer stated it: AUTHENTICATED');
    expect(text).toContain('Officer decision: DISMISSED by Ravi Nair, 2026-12-22T07:00:00.000Z. Reason: Agreed later');
    expect(text).not.toMatch(/%|score|guilt|genuine/i);
  });

  it('say what was replaced, left out, not decided, or broke off', () => {
    const text = findingLines({ findings: [{ ...finding, replaced: true, decisions: [] }], findingsLeftOut: 2, failedChecks: [{ error: 'Store down.', at: '2026-12-22T06:00:00.000Z', files: ['r17.pdf'] }] }).join('\n');
    expect(text).toContain('Replaced by a newer comparison');
    expect(text).not.toContain('FIR');
    expect(text).toContain('Officer decision: none yet');
    expect(text).toContain('2 results rest on files that are not in this package');
    expect(text).toContain('A check broke off and gave no result: Store down. (r17.pdf)');
    expect(findingLines({ findings: [], findingsLeftOut: 0, failedChecks: [] })).toEqual(['No results of checks for the files in this package.']);
  });

  it('keep what was read, what an officer says and the second officer apart', () => {
    const at = '2026-12-22T08:00:00.000Z';
    const text = findingLines({ findings: [{
      ...finding, basis: 'WITH_CORRECTION', correctionState: 'WAITING', asRead: { findingId: 'f0', outcome: 'SUPPORTED' },
      corrections: [{
        what: 'Sum', read: '4.00', corrected: '5.00', typed: '5', file: 'r17.pdf', place: 'page 2', why: 'I read it so', by: 'Ravi Nair', at, standing: 'STANDS', withdrawn: null,
        comparison: { state: 'DOES_NOT_MATCH', because: '', text: '4', picture: '4' }, secondOfficer: 'WAITING', answer: null, counts: false,
      }],
      decisions: [{ decision: 'ACCEPTED', reason: 'Sure', by: 'Ravi Nair', at, secondOfficer: 'REFUSED', answer: { answer: 'REFUSED', reason: 'It says 4', by: 'Asha Rao', at } }],
      contests: [{
        says: 'CONTRADICTED', reason: 'My sum', basis: { kind: 'CALCULATION', text: 'By this calculation: 2 + 2 = 5', file: null, place: null }, by: 'Ravi Nair', at, standing: 'STANDS', checkedAt: at, error: null,
        recheck: { answer: 'RESULT_STANDS', outcome: 'SUPPORTED', because: '2 + 2 = 4, not 5.', steps: [{ what: 'The calculation of the officer', found: '2 + 2 = 4, not 5.', holds: false, places: [] }], missing: [], nextStep: 'Look at both.' },
        state: 'DIFFER', secondOfficer: 'WAITING', answer: null,
      }],
    }] }).join('\n');
    expect(text).toContain('It waits for a second officer and does not count until then. The result as read: SUPPORTED.');
    expect(text).toContain('Sum: read as 4.00, corrected to 5 (r17.pdf, page 2). Reason: I read it so. It does not match what was read on the page. Waits for a second officer');
    expect(text).toContain('Reason: Sure. Second officer: REFUSED by Asha Rao');
    expect(text).toContain('The officer says: the values do not agree. By this calculation: 2 + 2 = 5. Reason: My sum');
    expect(text).toContain('The result stands. 2 + 2 = 4, not 5.');
    expect(text).toContain('Officer and check do not agree. Waits for a second officer');
  });

  it('point to the manifest where the letters cannot be printed', () => {
    expect(printable('Bill – “R17” é')).toBe('Bill – “R17” é');
    expect(printable('₹ 500 दिल्ली पेपर, Delhi')).toBe('[see manifest.json] 500 [see manifest.json], Delhi');
  });
});
