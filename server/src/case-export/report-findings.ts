/** The results of the checks as lines of the printed report. */
import type { ManifestContest, ManifestCorrection, ManifestFinding, ManifestFindings, PackagedFinding, PackagedFindings } from './export-findings.service.js';

/** The fonts of the report know Western letters only. Anything else would print as nonsense. */
export const printable = (text: string, seeAlso = 'manifest.json') => text.replace(/[^\x20-\x7e\xa0-\xff\n–—‘’“”•…€]+(?:\s+[^\x20-\x7e\xa0-\xff\n–—‘’“”•…€]+)*/gu, `[see ${seeAlso}]`);

const WHAT: Record<string, string> = {
  invoice_total: 'Invoice', supplier_confirmed_total: 'Reply of the supplier', amount_paid: 'Payment', document_total: 'Other file',
  closing_balance: 'Closing balance', opening_balance_and_entries: 'Opening balance and entries',
  field_of_file: 'File', reference_field: 'Authorised reference', authorised_reference: 'Authorised reference, received',
};

type Shown = ManifestFinding & Partial<Pick<PackagedFinding, 'says' | 'limits' | 'reference'>>;

/** Officers write as they like. Where more follows, a sentence has to end. */
const ended = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
const SECOND: Record<string, string> = {
  WAITING: ' Waits for a second officer and does not count until then.', NOT_ANSWERED: ' No second officer had answered before it was followed by something newer. It does not count.',
};
type Decision = ManifestFinding['decisions'][number];
const second = ({ secondOfficer, answer }: Pick<Decision, 'secondOfficer' | 'answer'>) =>
  (answer ? ` Second officer: ${answer.answer} by ${answer.by}, ${answer.at}. Reason: ${answer.reason}` : SECOND[secondOfficer] ?? '');

const STATE: Record<string, string> = {
  COUNTS: 'This result rests on what an officer says a paper reads.',
  WAITING: 'This result rests on what an officer says a paper reads. It waits for a second officer and does not count until then.',
  REFUSED: 'This result rests on what an officer says a paper reads. A second officer refused that, so it does not count.',
  NO_LONGER: 'This result rests on a correction that was taken back or replaced. It does not count.',
};
const COMPARED: Record<string, string> = { MATCHES: 'It matches what was read on the page.', DOES_NOT_MATCH: 'It does not match what was read on the page.', NOT_COMPARED: 'It could not be compared with the page.' };

function correctionLine(one: ManifestCorrection): string {
  return `Correction by ${one.by}, ${one.at}: ${one.what}: read as ${one.read ?? 'nothing certain'}, corrected to ${one.typed} (${[one.file, one.place].filter(Boolean).join(', ')}). Reason: ${ended(one.why)} `
    + `${COMPARED[one.comparison.state]}${one.withdrawn ? ` Taken back ${one.withdrawn.at}. Reason: ${ended(one.withdrawn.reason)}` : ''}${second(one)}`;
}

const SAYS: Record<string, string> = { SUPPORTED: 'the values agree', CONTRADICTED: 'the values do not agree', INCONCLUSIVE: 'it cannot be said from these papers' };
const ANSWER: Record<string, string> = { AGREES_WITH_OFFICER: 'It agrees with the officer.', RESULT_STANDS: 'The result stands.', CANNOT_BE_SETTLED: 'It cannot be settled from these papers.' };
const HOLDS = { true: 'yes', false: 'no', null: 'cannot be said' };

function contestLines(one: ManifestContest): string[] {
  const { basis, recheck } = one;
  return [
    `Contested by ${one.by}, ${one.at}. The officer says: ${SAYS[one.says]}. ${ended(basis.text)}${basis.file ? ` (${[basis.file, basis.place].filter(Boolean).join(', ')})` : ''} Reason: ${one.reason}`,
    ...(recheck
      ? [
        `Checked again ${one.checkedAt}. ${ANSWER[recheck.answer]} ${recheck.because}`,
        ...recheck.steps.map(({ what, found, holds, places }) =>
          `Step: ${what}: ${ended(found)} Holds: ${HOLDS[`${holds}`]}.${places.length ? ` (${places.map(({ file, place }) => [file, place].filter(Boolean).join(', ')).join('; ')})` : ''}`),
        `Next step after this: ${recheck.nextStep}`,
      ]
      : [`The check of this broke off and gave no answer: ${one.error}`]),
    ...(one.state === 'DIFFER' ? [`Officer and check do not agree.${second(one)}`] : []),
  ];
}

function linesOf(finding: Shown, number: number): string[] {
  const { origin, reference } = finding;
  return [
    `${number}. ${finding.title}`,
    `Result of the rule: ${finding.outcome}. Rule ${finding.ruleId}, version ${finding.ruleVersion ?? 'not known'}. Compared ${finding.comparedAt}`,
    ...(finding.correctionState ? [`${STATE[finding.correctionState]}${finding.asRead ? ` The result as read: ${finding.asRead.outcome}.` : ''}`, ...finding.corrections.map(correctionLine)] : []),
    ...(finding.replaced ? ['Replaced by a newer comparison.'] : []),
    ...(finding.sourcesReplaced ? ['Something this result rests on has changed since. It has to be compared again.'] : []),
    ...(finding.fir ? [finding.fir] : []),
    ...(finding.says ? [`Said by the rule: ${finding.says}`] : []),
    ...(finding.calculation ? [`Calculation: ${finding.calculation}`] : []),
    ...finding.sources.map(({ what, value, file, place }) => `Source: ${WHAT[what] ?? what}: ${[value ?? 'no value found', file, place].filter(Boolean).join(', ')}`),
    ...finding.conflicts.map(({ what, values }) => `Does not agree: ${what}: ${values.map(({ value, file, place }) => `${value} (${[file, place].filter(Boolean).join(', ')})`).join(' / ')}`),
    ...finding.missing.map((text) => `Missing or different: ${text}`),
    ...(origin ? [`Origin of the other paper, as an officer stated it: ${origin.state}. ${origin.statement ? `"${origin.statement}" ` : ''}${origin.recordedBy}, ${origin.recordedAt}${origin.method.startsWith('test-double') ? ' (a stand-in for tests, not a real check)' : ''}`] : []),
    ...(reference ? [`Reference: ${reference.agency}, authorised by ${reference.authorisedBy}, ${reference.authorityReference}. Name in the certificate: ${reference.signer?.name ?? 'none'}.${reference.test ? ' A TEST, not a real verification.' : ''}`, ...(finding.limits ?? [])] : []),
    ...(finding.decisions.length ? finding.decisions.map((one) => `Officer decision: ${one.decision} by ${one.by}, ${one.at}.${one.inView ? ` In view when accepting, where checks do not agree: ${one.inView.join(' ')}` : ''} Reason: ${second(one) ? ended(one.reason) : one.reason}${second(one)}`) : ['Officer decision: none yet.']),
    ...finding.contests.flatMap(contestLines),
    `Next step: ${finding.nextStep}`,
    '',
  ];
}

type Results = Partial<Omit<ManifestFindings, 'findings'>> & { findings?: Shown[]; leftOut?: PackagedFindings['leftOut'] };

export function findingLines({ findings = [], findingsLeftOut = 0, failedChecks = [], leftOut = [] }: Results): string[] {
  const unclear = leftOut.filter(({ code }) => code !== 'FILE_NOT_LISTED');
  const lines = [
    ...findings.flatMap((finding, index) => linesOf(finding, index + 1)),
    ...failedChecks.map(({ error, files }) => `A check broke off and gave no result: ${error} (${files.join(', ')})`),
    ...(findingsLeftOut ? [`${findingsLeftOut === 1 ? '1 result rests' : `${findingsLeftOut} results rest`} on files that are not in this package and ${findingsLeftOut === 1 ? 'is' : 'are'} not shown.`] : []),
    ...unclear.map(({ ruleId, outcome, reason }) => `A result of the rule ${ruleId} (${outcome}) is not shown: ${reason}`),
  ];
  return lines.length ? lines : ['No results of checks for the files in this package.'];
}
