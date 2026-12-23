'use client';

import { useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ListState } from '@/features/access/components/list-state';
import { formatIST } from '@/features/cases/lib/format';
import { useCan } from '@/lib/hooks/use-can';
import { useAskForErasure, useErasureRequests } from '../api/erasure';
import { STATE } from '../lib/erasure-words';
import { ErasureRequestPanel } from './erasure-request';

export function ErasureRequests() {
  const requests = useErasureRequests();
  const mayAsk = useCan('system', 'config');
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="space-y-8">
      <p className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium">
        This is a rehearsal. Nothing is deleted here, and no setting turns deletion on.
      </p>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <section aria-labelledby="erasure-list" className="space-y-2">
          <h2 id="erasure-list" className="text-lg font-semibold">Requests</h2>
          <ListState query={requests} empty="No erasure has been asked for.">
            {(rows) => (
              <ul className="divide-y divide-border border-y border-border">
                {rows.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="font-medium">{STATE[row.state]}</p>
                      <p className="break-all text-xs text-muted-foreground">Case {row.caseId}, asked for {formatIST(row.requestedAt)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {row.legalHold && <Badge variant="destructive">Legal hold</Badge>}
                      <Button size="sm" variant="outline" aria-expanded={openId === row.id} aria-label={`Open the request for case ${row.caseId}`}
                        onClick={() => setOpenId(openId === row.id ? null : row.id)}>
                        {openId === row.id ? 'Close' : 'Open'}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </ListState>
        </section>
        {mayAsk && <AskForm />}
      </div>
      {openId && <ErasureRequestPanel key={openId} id={openId} />}
    </div>
  );
}

function AskForm() {
  const id = useId();
  const [caseId, setCaseId] = useState('');
  const [reason, setReason] = useState('');
  const ask = useAskForErasure();
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        ask.mutate({ caseId: caseId.trim(), reason: reason.trim() }, { onSuccess: () => { setCaseId(''); setReason(''); } });
      }}
    >
      <h2 className="text-lg font-semibold">Ask for an erasure</h2>
      <div className="space-y-1">
        <Label htmlFor={`${id}-case`}>Case ID</Label>
        <Input id={`${id}-case`} value={caseId} onChange={(event) => setCaseId(event.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-reason`}>Order and reason</Label>
        <Textarea id={`${id}-reason`} value={reason} maxLength={4000} onChange={(event) => setReason(event.target.value)} />
        <p className="text-xs text-muted-foreground">Number and date of the order. Leave names of people out: this text is kept.</p>
      </div>
      {ask.isError && <p role="alert" className="text-sm text-destructive">{ask.error.message}</p>}
      {ask.isSuccess && <p role="status" className="text-sm text-verified">Asked for. Two other people have to approve it.</p>}
      <Button type="submit" disabled={!caseId.trim() || !reason.trim() || ask.isPending}>{ask.isPending ? 'Saving...' : 'Ask for it'}</Button>
    </form>
  );
}
