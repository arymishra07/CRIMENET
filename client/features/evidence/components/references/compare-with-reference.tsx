'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useCompareWithReference, type Reference } from '../../api/references';
import { mayBeSpokenOf, nameInList } from '../../api/what-file';
import type { EvidenceItem } from '../vault/vault-grid';
import { EMPTY_ROW, FieldRows, filledRows } from './field-rows';

export function CompareWithReference({ caseId, reference, files, onClose }: { caseId: string; reference: Reference; files: EvidenceItem[]; onClose: () => void }) {
  const [subjectFileId, setSubject] = useState('');
  const [rows, setRows] = useState([...reference.covers.map(({ field }) => ({ ...EMPTY_ROW, field })), EMPTY_ROW].slice(0, 50));
  const compare = useCompareWithReference(caseId);
  // A field without a value is one the officer does not want to compare.
  const fields = filledRows(rows.filter(({ value, page }) => value.trim() || page.trim()));
  return (
    <form
      aria-label={`Compare a file with ${reference.fileName}`}
      className="space-y-3 rounded-md border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (fields) compare.mutate({ referenceFileId: reference.evidenceFileId, subjectFileId, fields }, { onSuccess: onClose });
      }}
    >
      <NativeSelect aria-label="File to compare" value={subjectFileId} onChange={(event) => setSubject(event.target.value)}>
        <NativeSelectOption value="">Choose the file to compare</NativeSelectOption>
        {files.filter((file) => file.id !== reference.evidenceFileId && mayBeSpokenOf(file)).map((file) => <NativeSelectOption key={file.id} value={file.id}>{nameInList(file)}</NativeSelectOption>)}
      </NativeSelect>
      <FieldRows legend="What that file says" rows={rows} onChange={setRows} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!subjectFileId || !fields || compare.isPending}>{compare.isPending ? 'Comparing' : 'Compare these fields'}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onClose}>Cancel</Button>
      </div>
      {compare.error && <p role="alert" className="text-destructive">{compare.error.message}</p>}
    </form>
  );
}
