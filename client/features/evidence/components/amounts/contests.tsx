import type { AmountCheck, AmountPlace } from '../../api/amount-checks';
import type { Contest } from '../../api/second-officer';
import { placeOf, SAYS, type Show } from './names';
import { SecondState } from './second-state';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const saysOf = (outcome: Contest['outcome']) => SAYS[outcome as Contest['says']] ?? SAYS.INCONCLUSIVE;
const ANSWERS = { AGREES_WITH_OFFICER: 'It agrees with the officer', RESULT_STANDS: 'The result stands', CANNOT_BE_SETTLED: 'It cannot be settled from these papers' };
const HOLDS = { true: 'Yes', false: 'No', null: 'Cannot be said' };

function Steps({ steps, nameOf }: { steps: NonNullable<Contest['recheck']>['steps']; nameOf: Show['nameOf'] }) {
  return (
    <details>
      <summary className="cursor-pointer">Each step of the new check</summary>
      <table className="mt-2 w-full text-left">
        <thead><tr className="text-muted-foreground"><th className="pr-3 font-normal">What was checked</th><th className="pr-3 font-normal">What was found</th><th className="font-normal">Holds</th></tr></thead>
        <tbody>
          {steps.map(({ what, found, holds, places }) => (
            <tr key={what} className="border-t align-top">
              <td className="py-1 pr-3">{what}</td>
              <td className="py-1 pr-3">
                {found}
                {places.some(({ locator }) => locator) && <span className="block text-muted-foreground">{places.map(({ evidenceFileId, locator }) => `${nameOf(evidenceFileId)}${placeOf(locator as AmountPlace | null)}`).join('; ')}</span>}
              </td>
              <td className="py-1">{HOLDS[`${holds}`]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function One({ contest, nameOf }: { contest: Contest; nameOf: Show['nameOf'] }) {
  const { recheck, basis, state } = contest;
  return (
    <li className={`space-y-2 rounded-md border p-3 ${contest.standing === 'STANDS' ? '' : 'text-muted-foreground'}`}>
      <dl className="grid gap-3 md:grid-cols-3">
        <div className="space-y-1">
          <dt className="text-muted-foreground">First result</dt>
          <dd className="font-medium">{saysOf(contest.outcome)}</dd>
        </div>
        <div className="space-y-1">
          <dt className="text-muted-foreground">{contest.by.name}, {when.format(new Date(contest.at))}</dt>
          <dd className="font-medium">{SAYS[contest.says]}</dd>
          <dd>{basis.text}</dd>
          <dd>Reason: {contest.reason}</dd>
        </div>
        <div className="space-y-1">
          <dt className="text-muted-foreground">Checked again{contest.checkedAt && `, ${when.format(new Date(contest.checkedAt))}`}</dt>
          {recheck ? <><dd className="font-medium">{ANSWERS[recheck.answer]}</dd><dd>{recheck.because}</dd></> : <dd role="status">The check broke off and gave no answer: {contest.error}</dd>}
        </div>
      </dl>
      {recheck && <Steps steps={recheck.steps} nameOf={nameOf} />}
      {recheck && <p>Next step: {recheck.nextStep}</p>}
      {state === 'DIFFER' && <p className="font-medium">Officer and check do not agree.<SecondState state={contest.secondOfficer} answer={contest.answer} /></p>}
      {contest.standing === 'FOLLOWED' && <p>This result was contested again after this.</p>}
    </li>
  );
}

/** The first result, what an officer holds against it, and what the check answers, beside each other. */
export function Contests({ check, nameOf }: Pick<Show, 'nameOf'> & { check: AmountCheck }) {
  const { contests } = check;
  if (contests.length === 0) return null;
  return <ol aria-label="Views of officers on this result" className="space-y-2">{contests.map((contest) => <One key={contest.id} contest={contest} nameOf={nameOf} />)}</ol>;
}
