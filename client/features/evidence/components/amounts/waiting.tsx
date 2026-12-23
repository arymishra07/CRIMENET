'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Note } from '@/features/cases/components/states';
import { WhoApproves } from '@/features/cases/components/who-approves';
import type { AmountPlace, AmountScope } from '../../api/amount-checks';
import { useAnswer, type useSecondOfficer, type WaitingItem } from '../../api/second-officer';
import { CorrectionFacts } from './corrections';
import { OUTCOME, SAYS, titleOf, type Show } from './names';

const DECIDED = { ACCEPTED: 'accepted', DISMISSED: 'dismissed', NEEDS_MORE: 'marked as needing more work' };

function Item({ item, caseId, nameOf, onOpen }: { item: WaitingItem } & Pick<Show, 'caseId' | 'nameOf' | 'onOpen'>) {
  const field = useId();
  const answer = useAnswer(caseId);
  const [reason, setReason] = useState('');
  const { correction, decision, contest } = item;
  const at = (correction?.locator ?? contest?.basis.locator ?? null) as AmountPlace | null;
  const fileId = correction?.evidenceFileId ?? contest?.basis.evidenceFileId;
  const send = (given: 'CONFIRMED' | 'REFUSED') => answer.mutate({ kind: item.kind, id: item.id, answer: given, reason: reason.trim() });

  return (
    <li className="space-y-2 rounded-md border p-3">
      {correction && <CorrectionFacts correction={correction} nameOf={nameOf} />}
      {decision && (
        <p>
          {item.by.name} {DECIDED[decision.decision]} the result &quot;{OUTCOME[decision.outcome].name}&quot;{decision.withCorrection && ' that rests on a correction'}: {titleOf({ scope: decision.scope as unknown as AmountScope })}. Reason: {item.reason}
        </p>
      )}
      {contest && <p>{item.by.name} does not agree with a result. {SAYS[contest.says]}. {contest.basis.text} Reason: {contest.reason} {contest.recheck && `Checked again: ${contest.recheck.because}`}</p>}
      {fileId && at?.kind === 'page' && <Button size="sm" variant="outline" onClick={() => onOpen({ id: fileId, page: at.page })}>Open page {at.page} of {nameOf(fileId)}</Button>}
      {item.mayAnswer ? (
        <div className="space-y-2">
          <label htmlFor={field} className="block font-medium">Reason for your answer</label>
          <Textarea id={field} rows={2} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" disabled={!reason.trim() || answer.isPending} onClick={() => send('CONFIRMED')}>Confirm</Button>
            <Button size="sm" variant="outline" disabled={!reason.trim() || answer.isPending} onClick={() => send('REFUSED')}>Refuse</Button>
          </div>
          {answer.error && <p role="alert" className="text-destructive">{answer.error.message}</p>}
        </div>
      ) : <Note>Another officer who may review this case has to answer. Nobody answers for themselves.</Note>}
    </li>
  );
}

/** What waits for a second officer in this case. */
export function Waiting({ query, ...show }: { query: ReturnType<typeof useSecondOfficer> } & Pick<Show, 'caseId' | 'nameOf' | 'onOpen'>) {
  if (query.isError) return <Note>What waits for a second officer could not be loaded.</Note>;
  const waiting = query.data?.waiting ?? [];
  if (waiting.length === 0) return null;
  return (
    <section aria-label="Waiting for a second officer" className="space-y-2 text-sm">
      <h4 className="font-medium">Waiting for a second officer ({waiting.length})</h4>
      <Note>None of this counts until another officer has looked at it. That is an ordinary second look, and says nothing about the officer.</Note>
      {waiting.some((item) => !item.mayAnswer) && <WhoApproves caseId={show.caseId} />}
      <ul className="space-y-2">{waiting.map((item) => <Item key={item.id} item={item} {...show} />)}</ul>
    </section>
  );
}
