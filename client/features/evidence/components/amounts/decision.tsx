'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Note } from '@/features/cases/components/states';
import { useCan } from '@/lib/hooks/use-can';
import { useDecide, type AmountCheck } from '../../api/amount-checks';
import { useFileChecks } from '../../api/file-checks';
import { Clashes } from '../detail/clash';
import type { Show } from './names';
import { SecondState } from './second-state';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const DECISIONS = { ACCEPTED: 'Accepted', DISMISSED: 'Dismissed', NEEDS_MORE: 'Marked as needing more work' };

/** What officers decided on one result, oldest first, and a form for the next decision. */
export function Decision({ check, caseId, onOpen }: Pick<Show, 'caseId' | 'onOpen'> & { check: AmountCheck }) {
  const id = useId();
  const mayDecide = useCan('case', 'update', caseId);
  const decide = useDecide(caseId);
  const [writing, setWriting] = useState(false);
  const [reason, setReason] = useState('');
  const { reviews, decisionInForce } = check;
  // Any file of the result will do: its clashes are the same from each of them.
  const fileId = check.sources.flatMap(({ claim }) => (claim && claim.kind !== 'source_authority' ? claim.observations : []))[0]?.evidenceFileId;
  const others = useFileChecks(caseId, fileId ?? '', { accepting: check.id, enabled: writing && Boolean(fileId) });
  const clashes = others.data?.clashes.filter(({ results }) => results.includes(check.id)) ?? [];

  const send = (decision: 'ACCEPTED' | 'DISMISSED') => decide.mutate(
    { id: check.id, decision, reason: reason.trim(), expectedReviews: reviews.length, ...(decision === 'ACCEPTED' && clashes.length > 0 && { clashesSeen: clashes.map(({ key }) => key) }) },
    { onSuccess: () => { setWriting(false); setReason(''); } },
  );

  return (
    <div className="space-y-2">
      {reviews.length === 0 ? <Note>No officer has decided on this result yet.</Note> : (
        <ol aria-label="Decisions of officers" className="space-y-1">
          {reviews.map(({ sequence, decision, reviewer, createdAt, reason: why, secondOfficer, answer, clashesSeen }) => (
            <li key={sequence} className={sequence === decisionInForce ? 'font-medium' : 'text-muted-foreground'}>
              {DECISIONS[decision]} by {reviewer.name}, {when.format(new Date(createdAt))}{reviews.length > 1 && sequence === decisionInForce && ' (counts now)'}: <span className="font-normal">{why}</span>
              {clashesSeen && <span className="block font-normal">In view when accepting, where checks do not agree: {[...new Set(clashesSeen.map(({ question }) => question))].join(' ')}</span>}
              <SecondState state={secondOfficer} answer={answer} />
            </li>
          ))}
        </ol>
      )}
      {mayDecide && !writing && (
        <Button size="sm" variant="outline" onClick={() => setWriting(true)}>{reviews.length ? 'Decide again' : 'Decide on this result'}</Button>
      )}
      {mayDecide && writing && (
        <form className="space-y-2 rounded-md border p-3" onSubmit={(event) => event.preventDefault()}>
          {others.isLoading && <p role="status">Looking for checks that say something else...</p>}
          {others.error && <p>Whether another check says something else could not be loaded: {others.error.message} The server asks for it before it accepts a result.</p>}
          {clashes.length > 0 && (
            <>
              <p className="font-medium">Another check says something else than this result.</p>
              <Note>Read both answers. If you accept the result all the same, say in your reason why. Both answers stay on record.</Note>
              <Clashes clashes={clashes} wayTo={({ evidenceFileId, page, fileName }) => ({ label: page ? `Open page ${page} of ${fileName}` : `Open ${fileName}`, go: () => onOpen({ id: evidenceFileId, page }) })} />
            </>
          )}
          <label htmlFor={id} className="block font-medium">Reason for your decision</label>
          <Textarea id={id} autoFocus value={reason} maxLength={2000} rows={2} onChange={(event) => setReason(event.target.value)} />
          <Note>Kept with your name and the time. It does not change what the rule found, and it cannot be taken back, only followed by a new decision. Setting aside a clear result counts only once another officer confirms it.</Note>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={decide.isPending || !reason.trim()} onClick={() => send('ACCEPTED')}>Accept result</Button>
            <Button type="button" size="sm" variant="outline" disabled={decide.isPending || !reason.trim()} onClick={() => send('DISMISSED')}>Dismiss result</Button>
            <Button type="button" size="sm" variant="ghost" disabled={decide.isPending} onClick={() => { setWriting(false); decide.reset(); }}>Cancel</Button>
          </div>
          {decide.isPending && <p role="status">Saving...</p>}
          {decide.error && <p role="alert" className="text-destructive">{decide.error.message}</p>}
        </form>
      )}
    </div>
  );
}
