/** The checks of each file as lines of the printed report: the one line above them, what does not agree, then every check. */
import type { CheckState } from '../evidence/checks/checks.schemas.js';
import type { PackagedChecks, PackagedFileChecks } from './export-checks.service.js';

const STATE: Record<CheckState, string> = {
  NO_PROBLEM_FOUND: 'no problem found', PROBLEM: 'PROBLEM', NEEDS_OFFICER: 'an officer has to look', NOT_FINISHED: 'NOT FINISHED', FAILED: 'FAILED', NOT_POSSIBLE: 'not possible',
};
type Rule = PackagedFileChecks['checks'][number]['rule'];
const by = (rule: Rule, at: string | null) => [rule && `rule ${rule.id}, version ${rule.version}`, at].filter(Boolean).join(', ');
const inBrackets = (text: string) => (text ? ` (${text})` : '');

function clashLines({ question, state, why, sides, answer }: PackagedFileChecks['clashes'][number]): string[] {
  return [
    `Checks do not agree: ${question}`,
    ...sides.map(({ check, text, file, page, at, rule }) => `One answer: ${check}: ${text} ${file}${page ? `, page ${page}` : ''}${inBrackets(by(rule, at))}`),
    `Why they can differ: ${why}`,
    state === 'OPEN' ? 'No officer has decided on this yet.' : `An officer has decided with both answers in view: ${answer!.by}, ${answer!.at}. Reason: ${answer!.reason}`,
  ];
}

/** `numbers`: where a result stands in the list of results of the same report. */
export function checkLines({ about, files }: PackagedChecks, numbers: Map<string, number>): string[] {
  return [
    about, '',
    ...files.flatMap(({ file, headline, notRun, clashes, checks }) => [
      `${file}: ${headline}`,
      `Checks that gave no result: ${notRun.length ? `${notRun.length} (${notRun.join(', ')})` : 'none'}.`,
      ...clashes.flatMap(clashLines),
      ...checks.map(({ name, state, says, at, rule, findingId }) => {
        const result = findingId && (numbers.has(findingId) ? ` Result ${numbers.get(findingId)} below.` : ' This result is not shown in this package.');
        return `Check: ${name}: ${STATE[state]}. ${says}${result || ''}${inBrackets(by(rule, at))}`;
      }),
      '',
    ]),
  ];
}
