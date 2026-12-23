'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { AmountCheck, AmountPlace } from '../../api/amount-checks';
import { useWithdraw, type Correction } from '../../api/second-officer';
import { placeOf, type Show } from './names';
import { SecondState } from './second-state';
import { FIELDS } from './value-fields';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const STATES: Record<string, string> = {
  COUNTS: 'This result rests on what an officer says a paper reads.',
  WAITING: 'This result rests on what an officer says a paper reads. It waits for a second officer and does not count until then.',
  REFUSED: 'A second officer refused the correction this result rests on. It does not count.',
  NO_LONGER: 'The correction this result rests on was taken back or replaced. It does not count.',
};
const COMPARED = { MATCHES: 'Matches what was read on the page.', DOES_NOT_MATCH: 'Does not match what was read on the page.', NOT_COMPARED: 'Could not be compared with the page.' };

/** An officer's own words about one value, with what was read beside them. */
export function CorrectionFacts({ correction, nameOf }: { correction: Correction; nameOf: Show['nameOf'] }) {
  const { field, read, typed, evidenceFileId, locator, comparison, by, at, why } = correction;
  return (
    <>
      <p>
        {FIELDS[field].name}, {nameOf(evidenceFileId)}{placeOf(locator as AmountPlace)}: read as <span className="font-mono">{read ?? 'nothing certain'}</span>, corrected to <span className="font-mono">{typed}</span>
      </p>
      <p>By {by.name}, {when.format(new Date(at))}: {why}</p>
      <p>
        {COMPARED[comparison.state]} {comparison.because}
        {comparison.text && <> The text of the file says <span className="font-mono">{comparison.text}</span>.</>}
        {comparison.picture && <> The picture of the page says <span className="font-mono">{comparison.picture}</span>.</>}
      </p>
    </>
  );
}

function TakeBack({ id, caseId }: { id: string; caseId: string }) {
  const field = useId();
  const withdraw = useWithdraw(caseId);
  const [reason, setReason] = useState<string | null>(null);
  if (reason === null) return <Button size="sm" variant="outline" onClick={() => setReason('')}>Take back my correction</Button>;
  return (
    <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (reason.trim()) withdraw.mutate({ id, reason: reason.trim() }); }}>
      <label htmlFor={field} className="block font-medium">Why do you take it back?</label>
      <Textarea id={field} rows={2} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!reason.trim() || withdraw.isPending}>{withdraw.isPending ? 'Checking again...' : 'Take back and check again'}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={withdraw.isPending} onClick={() => setReason(null)}>Cancel</Button>
      </div>
      {withdraw.error && <p role="alert" className="text-destructive">{withdraw.error.message}</p>}
    </form>
  );
}

/** Says of a result that it rests on corrections, before anything it says. */
export function Corrections({ check, caseId, officerId, nameOf }: Show & { check: AmountCheck }) {
  if (!check.correctionState) return null;
  return (
    <div className="space-y-2">
      <p className="font-medium">{STATES[check.correctionState]}</p>
      <ul aria-label="Corrections of officers" className="space-y-3 border-l-2 border-attention pl-3">
        {check.corrections.map((correction) => (
          <li key={correction.id} className="space-y-1">
            <CorrectionFacts correction={correction} nameOf={nameOf} />
            {correction.withdrawn ? <p>Taken back: {(correction.withdrawn as { reason: string }).reason}</p> : <SecondState state={correction.secondOfficer} answer={correction.answer} />}
            {correction.by.id === officerId && correction.standing === 'STANDS' && <TakeBack id={correction.id} caseId={caseId} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
