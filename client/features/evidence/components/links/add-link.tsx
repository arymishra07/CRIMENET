'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { useAddLink, type LinkKind } from '../../api/source-links';
import { mayBeSpokenOf, mayProve, nameInList } from '../../api/what-file';
import type { EvidenceItem } from '../vault/vault-grid';
import { KINDS } from './kinds';

/** An officer's own link. It is listed like a proposed one and counts once it is accepted. */
export function AddLink({ caseId, files }: { caseId: string; files: EvidenceItem[] }) {
  const [open, setOpen] = useState(false);
  const [fromFileId, setFrom] = useState('');
  const [toFileId, setTo] = useState('');
  const [kind, setKind] = useState<LinkKind>('DERIVED_FROM');
  const [reason, setReason] = useState('');
  const field = useId();
  const add = useAddLink(caseId);
  // A file that supports or contradicts another one has to be evidence. A link that only cites may name any file.
  const speaks = kind === 'SUPPORTS' || kind === 'CONTRADICTS';
  const first = speaks ? files.filter(mayProve) : files;
  const second = speaks ? files.filter(mayBeSpokenOf) : files;
  const among = (list: EvidenceItem[], chosen: string) => list.some(({ id }) => id === chosen);
  const ready = among(first, fromFileId) && among(second, toFileId) && fromFileId !== toFileId && reason.trim();
  const close = () => {
    setOpen(false);
    setFrom('');
    setTo('');
    setReason('');
  };

  if (!open) return <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Add a link</Button>;
  const file = (label: string, list: EvidenceItem[], value: string, onChange: (id: string) => void) => (
    <NativeSelect aria-label={label} value={among(list, value) ? value : ''} onChange={(event) => onChange(event.target.value)}>
      <NativeSelectOption value="">Choose a file</NativeSelectOption>
      {list.map((one) => <NativeSelectOption key={one.id} value={one.id}>{nameInList(one)}</NativeSelectOption>)}
    </NativeSelect>
  );
  return (
    <form
      aria-label="Add a link"
      className="space-y-2 rounded-md border p-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        add.mutate({ fromFileId, toFileId, kind, reason: reason.trim() }, { onSuccess: close });
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {file('First file', first, fromFileId, setFrom)}
        <NativeSelect aria-label="Kind of link" value={kind} onChange={(event) => setKind(event.target.value as LinkKind)}>
          {Object.entries(KINDS).map(([value, words]) => <NativeSelectOption key={value} value={value}>{words}</NativeSelectOption>)}
        </NativeSelect>
        {file('Second file', second, toFileId, setTo)}
      </div>
      <label htmlFor={field} className="font-medium">Why these files belong together</label>
      <Textarea id={field} value={reason} maxLength={2000} onChange={(event) => setReason(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!ready || add.isPending}>Add this link</Button>
        <Button type="button" size="sm" variant="outline" onClick={close}>Cancel</Button>
      </div>
      {add.error && <p role="alert" className="text-destructive">{add.error.message}</p>}
    </form>
  );
}
