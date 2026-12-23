/** The one line above the checks of a file. It follows a fixed order and counts no votes: one open point is enough. */
import type { CheckState, Headline, HeadlineState } from './checks.schemas.js';

export interface Counted { state: CheckState; name: string }
interface Standing {
  checks: Counted[];
  /** The file cannot be opened now. */
  locked: boolean;
  /** The questions on which checks do not agree and nobody has decided. */
  clashes: string[];
}

const NO_RESULT: CheckState[] = ['NOT_FINISHED', 'FAILED', 'NOT_POSSIBLE'];

export function headlineOf({ checks, locked, clashes }: Standing): Headline {
  const named = (...states: CheckState[]) => [...new Set(checks.filter(({ state }) => states.includes(state)).map(({ name }) => name))].join(', ');
  const has = (...states: CheckState[]) => checks.some(({ state }) => states.includes(state));
  const [state, text]: [HeadlineState, string] =
    locked ? ['LOCKED', 'This file is locked and cannot be opened.']
    : has('PROBLEM') ? ['PROBLEM', `A check found a problem: ${named('PROBLEM')}.`]
    : clashes.length ? ['CLASH', `Checks do not agree: ${[...new Set(clashes)].join(' ')}`]
    : has('NEEDS_OFFICER') ? ['NEEDS_OFFICER', `An officer has to look at: ${named('NEEDS_OFFICER')}.`]
    : has('NOT_FINISHED', 'FAILED') ? ['NOT_COMPLETE', `Not every check has a result yet: ${named('NOT_FINISHED', 'FAILED')}.`]
    : has('NO_PROBLEM_FOUND') ? ['NO_PROBLEM_FOUND', 'No problem found in the checks that ran.']
    : ['NO_CHECKS', 'No check has given a result for this file.'];
  return { state, text, clashes: clashes.length, notRun: checks.filter((check) => NO_RESULT.includes(check.state)).map(({ name }) => name) };
}
