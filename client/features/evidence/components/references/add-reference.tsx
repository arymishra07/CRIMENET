'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useAddReference } from '../../api/references';
import type { EvidenceItem } from '../vault/vault-grid';
import { EMPTY_ROW, FieldRows, filledRows } from './field-rows';

const TEXTS = [
  ['agency', 'Agency that answered'],
  ['authorisedBy', 'Officer who authorised it, with office'],
  ['authorityReference', 'Number or date of the order or letter'],
  ['receivedHow', 'How the answer reached this office'],
] as const;
const BLANK = { evidenceFileId: '', agency: '', authorisedBy: '', authorityReference: '', receivedHow: '', receivedOn: '', statedSha256: '' };

/** The file itself is uploaded to the case first. */
export function AddReference({ caseId, files }: { caseId: string; files: EvidenceItem[] }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(BLANK);
  const [rows, setRows] = useState([EMPTY_ROW]);
  const add = useAddReference(caseId);
  const id = useId();
  const covers = filledRows(rows);
  const { statedSha256, ...needed } = form;
  const ready = covers && Object.values(needed).every((value) => value.trim());
  const set = (change: Partial<typeof BLANK>) => setForm((before) => ({ ...before, ...change }));
  const close = () => {
    setOpen(false);
    setForm(BLANK);
    setRows([EMPTY_ROW]);
  };

  if (!open) return <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Record an authorised reference</Button>;
  return (
    <form
      aria-label="Record an authorised reference"
      className="space-y-3 rounded-md border p-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (covers) add.mutate({ ...needed, covers, ...(statedSha256.trim() && { statedSha256: statedSha256.trim() }) }, { onSuccess: close });
      }}
    >
      <NativeSelect aria-label="File with the answer" value={form.evidenceFileId} onChange={(event) => set({ evidenceFileId: event.target.value })}>
        <NativeSelectOption value="">Choose the file with the answer</NativeSelectOption>
        {files.map((file) => <NativeSelectOption key={file.id} value={file.id}>{file.title}</NativeSelectOption>)}
      </NativeSelect>
      <div className="grid gap-3 sm:grid-cols-2">
        {TEXTS.map(([name, label]) => (
          <div key={name} className="space-y-1">
            <label htmlFor={`${id}-${name}`} className="font-medium">{label}</label>
            <Input id={`${id}-${name}`} value={form[name]} maxLength={300} onChange={(event) => set({ [name]: event.target.value })} />
          </div>
        ))}
        <div className="space-y-1">
          <label htmlFor={`${id}-on`} className="font-medium">Received on</label>
          <Input id={`${id}-on`} type="date" value={form.receivedOn} onChange={(event) => set({ receivedOn: event.target.value })} />
        </div>
        <div className="space-y-1">
          <label htmlFor={`${id}-hash`} className="font-medium">SHA-256 that the agency gave, if any</label>
          <Input id={`${id}-hash`} className="font-mono" value={statedSha256} maxLength={64} onChange={(event) => set({ statedSha256: event.target.value })} />
        </div>
      </div>
      <FieldRows legend="What the answer covers" rows={rows} onChange={setRows} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!ready || add.isPending}>Record it</Button>
        <Button type="button" size="sm" variant="outline" onClick={close}>Cancel</Button>
      </div>
      {add.error && <p role="alert" className="text-destructive">{add.error.message}</p>}
    </form>
  );
}
