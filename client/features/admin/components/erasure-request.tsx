'use client';

import { useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ErrorState, LoadingState, Note, Panel } from '@/features/cases/components/states';
import { formatIST } from '@/features/cases/lib/format';
import { useErasureRequest, useErasureStep, useSaveReceipt, type ErasureRequest } from '../api/erasure';
import { STATE, STORES } from '../lib/erasure-words';
import { ErasurePlaces } from './erasure-places';

export function ErasureRequestPanel({ id }: { id: string }) {
  const { data, error, isPending, refetch } = useErasureRequest(id);
  if (isPending) return <LoadingState label="Loading the request..." />;
  if (error) return <ErrorState title="The request could not be loaded" message={error.message} onRetry={() => void refetch()} />;
  return <OpenRequest request={data} />;
}

function OpenRequest({ request }: { request: ErasureRequest }) {
  const take = useErasureStep(request);
  return (
    <Panel title="Erasure request" meta={request.legalHold && <Badge variant="destructive">Legal hold</Badge>}>
      <Facts request={request} />
      {/* A new number means a new state: what was typed or ticked for the old one is gone. */}
      <Steps key={request.fence} request={request} take={take} />
      {take.isPending && <p role="status" className="text-sm text-muted-foreground">Working...</p>}
      {take.isError && <p role="alert" className="text-sm text-destructive">{take.error.message}</p>}
      {request.inventory ? <ErasurePlaces places={request.places} /> : <Note>Nothing has been counted yet.</Note>}
      <Receipt id={request.id} />
    </Panel>
  );
}

function Facts({ request }: { request: ErasureRequest }) {
  const { approvals, closed, inventory } = request;
  const given = (approval: ErasureRequest['approvals']['supervisor']) =>
    approval ? `${approval.by.name}${approval.at ? `, ${formatIST(approval.at)}` : ''}` : 'Not given';
  const facts: Array<[string, string]> = [
    ['State', STATE[request.state]],
    ['Legal hold', request.legalHold ? 'Yes. Nothing goes on until it is lifted.' : 'No'],
    ['Case', request.caseId],
    ['Asked for by', `${request.requestedBy.name}, ${formatIST(request.requestedAt)}`],
    ['Order and reason', request.reason],
    ['Approval of a supervisor or station head', given(approvals.supervisor)],
    ['Approval of an administrator', given(approvals.administrator)],
  ];
  if (closed) facts.push(['Ended by', `${closed.by.name}, ${formatIST(closed.at)}. ${closed.reason}`]);
  if (inventory) {
    facts.push(
      ['Counted', formatIST(inventory.at)],
      ['Backups', inventory.backupsUntil ? `Would hold the data until ${formatIST(inventory.backupsUntil)} at least` : 'Hold the data. Nobody has set for how long.'],
      ['Fingerprint of the counts', inventory.hash],
    );
  }
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[14rem_minmax(0,1fr)]">
      {facts.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Steps({ request, take }: { request: ErasureRequest; take: ReturnType<typeof useErasureStep> }) {
  const id = useId();
  const [reason, setReason] = useState('');
  const [away, setAway] = useState<string[]>([]);
  const [checked, setChecked] = useState<string[]>([]);
  const may = (step: ErasureRequest['may'][number]) => request.may.includes(step);
  const byHand = request.places.filter(({ plan }) => plan === 'BY_HAND');
  const busy = take.isPending;
  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((one) => one !== value) : [...list, value]);
  if (request.may.length === 0) return null;

  return (
    <div className="space-y-4 border-y border-border/40 py-4 text-sm">
      {may('APPROVE') && <Button size="sm" disabled={busy} onClick={() => take.mutate({ step: 'approve' })}>Approve</Button>}
      {may('INVENTORY') && (
        <Button size="sm" variant={request.inventory ? 'outline' : 'default'} disabled={busy} onClick={() => take.mutate({ step: 'inventory' })}>
          {request.inventory ? 'Count again' : 'Count what is held'}
        </Button>
      )}
      {may('REHEARSE') && (
        <div className="space-y-2">
          <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <legend className="mb-1 font-medium">Rehearse a failure: these simulated stores do not answer</legend>
            {STORES.map((store) => (
              <label key={store.id} className="flex items-center gap-2">
                <input type="checkbox" checked={away.includes(store.id)} onChange={() => setAway(toggle(away, store.id))} />
                {store.label}
              </label>
            ))}
          </fieldset>
          <Button size="sm" disabled={busy}
            onClick={() => take.mutate({ step: 'rehearse', outage: STORES.map((store) => store.id).filter((store) => away.includes(store)) })}>
            {request.state === 'INVENTORIED' ? 'Start the rehearsal' : 'Go on with the rehearsal'}
          </Button>
        </div>
      )}
      {may('FINISH') && (
        <div className="space-y-2">
          <fieldset className="space-y-2">
            <legend className="mb-1 font-medium">The server cannot reach these. Tick what somebody has gone through:</legend>
            {byHand.map(({ place, what, note }) => (
              <label key={place} className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={checked.includes(place)} onChange={() => setChecked(toggle(checked, place))} />
                <span>{what}{note && <span className="block text-xs text-muted-foreground">{note}</span>}</span>
              </label>
            ))}
          </fieldset>
          <Button size="sm" disabled={busy || checked.length < byHand.length} onClick={() => take.mutate({ step: 'finish', checkedByHand: checked })}>
            Finish the rehearsal
          </Button>
        </div>
      )}
      {(may('REFUSE') || may('WITHDRAW')) && (
        <div className="max-w-xl space-y-2">
          <Label htmlFor={`${id}-reason`}>Why the request ends</Label>
          <Textarea id={`${id}-reason`} value={reason} maxLength={4000} onChange={(event) => setReason(event.target.value)} />
          <Button size="sm" variant="outline" disabled={busy || !reason.trim()}
            onClick={() => take.mutate({ step: may('REFUSE') ? 'refuse' : 'withdraw', reason: reason.trim() })}>
            {may('REFUSE') ? 'Refuse the request' : 'Withdraw the request'}
          </Button>
        </div>
      )}
    </div>
  );
}

function Receipt({ id }: { id: string }) {
  const save = useSaveReceipt(id);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate()}>Save the receipt</Button>
      <Note>Ids, times and counts only. Nothing about the case, not even its id.</Note>
      {save.isError && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
    </div>
  );
}
