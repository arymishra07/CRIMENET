'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { Note } from '@/features/cases/components/states';
import { ORIGINS, useCompare, type Origin } from '../../api/amount-checks';
import type { EvidenceItem } from '../vault/vault-grid';

const SHORTEST = 10;
const ORIGIN_NAMES: Record<Origin, string> = {
  AUTHENTICATED: 'I found out that it comes from the supplier',
  NOT_CONFIRMED: 'I checked and could not confirm it',
  UNAVAILABLE: 'I tried, but could not check it',
};
type Rounding = 'EXACT' | 'WHOLE_RUPEE';

function Choice({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block font-medium">{label}</label>
      <NativeSelect id={id} className="w-full" value={value} onChange={(event) => onChange(event.target.value)}>{children}</NativeSelect>
    </div>
  );
}

/** Starts a comparison of two files of the case. The server finds the result; nothing here can name one. */
export function CompareForm({ caseId, papers }: { caseId: string; papers: EvidenceItem[] }) {
  const howId = useId();
  const compare = useCompare(caseId);
  const [invoice, setInvoice] = useState('');
  const [source, setSource] = useState('');
  const [rounding, setRounding] = useState<Rounding | ''>('');
  const [origin, setOrigin] = useState<Origin | ''>('');
  const [how, setHow] = useState('');

  if (papers.length < 2) return <Note>A comparison needs at least two PDF files that are open and have been read. Upload them first, or wait until they are read.</Note>;

  const ready = invoice && source && invoice !== source && (!origin || how.trim().length >= SHORTEST);
  const pick = (set: (value: string) => void) => (value: string) => { compare.reset(); set(value); };
  const send = () => compare.mutate({
    invoiceFileId: invoice, sourceFileId: source, ...(rounding && { rounding }), ...(origin && { origin: { state: origin, how: how.trim() } }),
    // Kept on the server from here on, so a second try must not record it again.
    onOriginRecorded: () => { setOrigin(''); setHow(''); },
  });

  return (
    <form className="space-y-3 rounded-md border p-3 text-sm" onSubmit={(event) => { event.preventDefault(); if (ready) send(); }}>
      <div className="grid gap-3 md:grid-cols-2">
        <Choice label="Invoice" value={invoice} onChange={pick(setInvoice)}>
          <NativeSelectOption value="">Choose a file</NativeSelectOption>
          {papers.map(({ id, title }) => <NativeSelectOption key={id} value={id}>{title}</NativeSelectOption>)}
        </Choice>
        <Choice label="Reply or other paper" value={source} onChange={pick(setSource)}>
          <NativeSelectOption value="">Choose a file</NativeSelectOption>
          {papers.filter(({ id }) => id !== invoice).map(({ id, title }) => <NativeSelectOption key={id} value={id}>{title}</NativeSelectOption>)}
        </Choice>
        <Choice label="Rounding" value={rounding} onChange={pick((value) => setRounding(value as Rounding | ''))}>
          <NativeSelectOption value="">As both papers state it</NativeSelectOption>
          <NativeSelectOption value="EXACT">Compare exactly</NativeSelectOption>
          <NativeSelectOption value="WHOLE_RUPEE">Round both to a whole rupee</NativeSelectOption>
        </Choice>
        <Choice label="Where does this paper come from?" value={origin} onChange={(value) => setOrigin(value as Origin | '')}>
          <NativeSelectOption value="">Record nothing now</NativeSelectOption>
          {ORIGINS.map((state) => <NativeSelectOption key={state} value={state}>{ORIGIN_NAMES[state]}</NativeSelectOption>)}
        </Choice>
      </div>
      {origin && (
        <div className="space-y-1">
          <label htmlFor={howId} className="block font-medium">How did you find out?</label>
          <Textarea id={howId} value={how} maxLength={2000} rows={2} onChange={(event) => setHow(event.target.value)} />
          <Note>At least {SHORTEST} characters.</Note>
        </div>
      )}
      <Note>
        What you record about the origin is your own statement, kept with your name and the time. A signature in the file or a name printed on it does not
        say who sent it. Ask in a way that does not rely on the paper itself. Without a statement, a reply stays unverified.
      </Note>
      <Button type="submit" size="sm" disabled={!ready || compare.isPending}>{compare.isPending ? 'Comparing...' : 'Compare'}</Button>
      {compare.error && <p role="alert" className="text-destructive">{compare.error.message}</p>}
      {compare.data && <p role="status">{compare.data}. The result is in the list below.</p>}
    </form>
  );
}
