'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { fetchChange, noteLook, type OutsideReport } from '../../api/outside-changes';
import { answerOf, between, gapText, nextSteps, when } from './outside-words';

type Act = OutsideReport['named'][number];

function Acts({ title, acts, open }: { title: string; acts: Act[]; open?: boolean }) {
  if (acts.length === 0) return null;
  return (
    <details open={open} className="space-y-1">
      <summary className="cursor-pointer font-medium">{title} ({acts.length})</summary>
      <ul className="space-y-1">
        {acts.map((act, i) => (
          <li key={i} className="break-words">
            The account {act.account ?? '(none given)'}{act.address ? ` from ${act.address}` : ' from the server itself'}, {when(act.at)}
            <span className="block text-xs text-muted-foreground">
              {act.operation}{act.program ? `, with the program ${act.program}` : ''}{act.exact ? '' : '. The record does not say which row or file.'}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Compared({ found }: { found: NonNullable<OutsideReport['found']> }) {
  const rows = [['Fingerprint', found.recordedSha256, found.presentSha256], ['Size in bytes', found.recordedSizeBytes, found.presentSizeBytes]] as const;
  return (
    <table className="w-full table-fixed text-left text-xs">
      <thead><tr><th className="w-28 py-1 font-medium" /><th className="font-medium">When it was received</th><th className="font-medium">Now</th></tr></thead>
      <tbody>
        {rows.map(([name, recorded, present]) => (
          <tr key={name} className="align-top"><th scope="row" className="py-1 font-medium">{name}</th><td className="break-all pr-3">{recorded ?? 'Not known'}</td><td className="break-all">{present ?? 'Not known'}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

function LookForm({ report }: { report: OutsideReport }) {
  const client = useQueryClient();
  const [note, setNote] = useState('');
  const look = useMutation({
    mutationFn: () => noteLook(report.id, note.trim()),
    onSuccess: () => Promise.all([['outside-changes'], ['outside-change', report.id], ['evidence-file'], ['security-alerts']].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
  return (
    <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); look.mutate(); }}>
      <Label htmlFor={`note-${report.id}`}>What you found, as {report.mayLookAs === 'ADMINISTRATOR' ? 'an administrator' : 'the officer in charge'}</Label>
      <Textarea id={`note-${report.id}`} value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
      <Button size="sm" type="submit" disabled={look.isPending || note.trim().length < 5}>I have looked at this</Button>
      {look.error && <p role="alert" className="text-destructive">{look.error.message}</p>}
    </form>
  );
}

/** Everything that is known about one change, and what is not. */
export function OutsideReportView({ id }: { id: string }) {
  const change = useQuery({ queryKey: ['outside-change', id], queryFn: () => fetchChange(id), retry: false });
  if (change.isPending) return <p role="status">Reading the records...</p>;
  if (change.error) return <p role="alert" className="text-destructive">{change.error.message}</p>;
  const report = change.data;
  const answer = answerOf(report);
  const steps = report.sessions.map((session) => `The account ${session.account}${session.address ? ` from ${session.address}` : ' from the server itself'}, ${when(session.from)} to ${session.to ? when(session.to) : 'not ended yet'}`);

  return (
    <div className="space-y-4 rounded-md border p-4 text-sm">
      {report.kind !== 'RECORDS' && (
        <div className="space-y-1">
          <p className="font-semibold">{answer.title}</p>
          <p className="text-muted-foreground">{answer.more}</p>
        </div>
      )}
      <p>
        {report.windowFrom ? `It happened ${between(report.windowFrom, report.windowTo)}: between the last time it was known to be right and the first time it was found changed.` : `It happened before ${when(report.windowTo)}. It was never checked before that.`}
        {report.found?.storeChangedAt && report.storeTimeFits && ` The file store says it was written ${when(report.found.storeChangedAt)}.`}
        {report.found?.storeChangedAt && report.storeTimeFits === false && ` The file store gives ${when(report.found.storeChangedAt)}, which cannot be right: the file was still good after that. Its clock was set back.`}
      </p>
      {report.found?.check === 'ERROR' && <p className="text-destructive">The file could not be checked. That does not mean that it is unchanged.</p>}
      {report.kind === 'FILE' && report.found && <Compared found={report.found} />}
      <Acts title="Recorded for this change" acts={report.named} open />
      {report.gaps.length > 0 && (
        <div className="space-y-1">
          <p className="font-medium">Gaps in the records</p>
          <ul className="space-y-1">{report.gaps.map((gap, i) => <li key={i}>{gapText(gap)}</li>)}</ul>
        </div>
      )}
      <Acts title="Other changes in the same time" acts={report.others} />
      <Acts title="Tried and refused" acts={report.refused} />
      {steps.length > 0 && (
        <details className="space-y-1">
          <summary className="cursor-pointer font-medium">Accounts with a direct connection to the database in that time ({steps.length})</summary>
          <ul className="space-y-1">{steps.map((step, i) => <li key={i}>{step}</li>)}</ul>
        </details>
      )}
      <div className="space-y-1">
        <p className="font-medium">What to do next</p>
        <ol className="list-decimal space-y-1 pl-5">{nextSteps(report).map((step) => <li key={step}>{step}</li>)}</ol>
      </div>
      {([['Administrator', report.administrator], ['Officer in charge', report.officer]] as const).map(([who, look]) => (
        <p key={who} className="break-words">
          <span className="font-medium">{who}: </span>{look ? `${look.name} looked ${when(look.at)}. ${look.note}` : 'has not looked yet.'}
        </p>
      ))}
      {report.state === 'OPEN' && report.mayLookAs && <LookForm report={report} />}
    </div>
  );
}
