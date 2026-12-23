"use client";

import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { UploadCloud } from 'lucide-react';
import { useCan } from '@/lib/hooks/use-can';
import { SOURCE_LABEL, SOURCE_TYPES, useUploadEvidence, type SourceType, type Uploaded } from '../../api/evidence';
import { CollectionFields, collectionOf, NOTHING_STATED } from './collection-fields';
import { takeLargeRecording } from '../../api/recording-upload';
import { FirQuestion, isAskedAbout, type WaitingFile } from './fir-question';
import { UploadEntry, type Entry } from './upload-entry';

/** What the answer means. An infected or repeated file must never read like a new one. */
function outcome(uploaded: Uploaded): Pick<Entry, 'state' | 'note'> {
  const status = uploaded.status.replace(/_/g, ' ').toLowerCase();
  if (uploaded.status === 'QUARANTINED') {
    return { state: 'quarantined', note: 'Quarantined: the virus scanner flagged this file. It will not be opened or processed.' };
  }
  if (uploaded.locked) {
    return { state: 'waiting', note: 'Kept, but locked: no virus scan has cleared this file yet. It is opened and read once one has.' };
  }
  if (uploaded.duplicate) {
    return { state: 'duplicate', note: `Already on this case. No second copy was added. Status: ${status}` };
  }
  return { state: 'accepted', note: `Received. Status: ${status}` };
}

/** `only` fixes what the files are, such as the FIR of the case. */
export function UploadWizard({ caseId, only }: { caseId: string; only?: SourceType }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [waiting, setWaiting] = useState<WaitingFile[]>([]);
  const [sourceType, setSourceType] = useState<string>(only ?? '');
  const [collection, setCollection] = useState(NOTHING_STATED);
  const [isDragging, setIsDragging] = useState(false);
  const upload = useUploadEvidence(caseId);
  const queryClient = useQueryClient();
  // A forensic expert hands in a file and says nothing about it; an officer of the case does that.
  const mayDescribe = useCan('evidence', 'upload', caseId);

  const update = (key: string, change: Partial<Entry>) =>
    setEntries((prev) => prev.map((e) => (e.key === key ? { ...e, ...change } : e)));

  /** Papers wait for the answer of the officer; everything else goes at once. */
  function take(files: File[]) {
    const all = files.map((file) => ({ key: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`, file }));
    setWaiting((prev) => [...prev, ...all.filter(({ file }) => isAskedAbout(file, sourceType))]);
    void send(all.filter(({ file }) => !isAskedAbout(file, sourceType)));
  }

  async function send(files: WaitingFile[]) {
    for (const { key, file, firAnswer } of files) {
      setEntries((prev) => [...prev, { key, file, state: 'sending' }]);
      try {
        const about = mayDescribe ? collectionOf(collection) : null;
        // It has a card of its own, with progress, pause and cancel.
        const large = await takeLargeRecording(queryClient, caseId, file, sourceType || undefined, about);
        if (large === 'GOES_ON' && (sourceType || about)) {
          update(key, { state: 'duplicate', note: 'This file was already on its way, so that upload goes on. What you filled in now was not saved; add it to the file once it is here.' });
          continue;
        }
        if (large) {
          setEntries((prev) => prev.filter((e) => e.key !== key));
          continue;
        }
        const uploaded = await upload.mutateAsync({ file, sourceType: sourceType || undefined, collection: about, firAnswer: isAskedAbout(file, sourceType) ? firAnswer : undefined });
        update(key, { ...outcome(uploaded), uploaded });
      } catch (error) {
        update(key, { state: 'failed', note: error instanceof Error ? error.message : 'Upload failed.' });
      }
    }
  }

  // Sending the same file again with a type records it on the file already stored.
  async function confirmType(entry: Entry, type: SourceType) {
    const answer = await upload.mutateAsync({ file: entry.file, sourceType: type });
    if (!answer.sourceType) throw new Error('The server did not record the type.');
    update(entry.key, { uploaded: { ...entry.uploaded!, sourceType: answer.sourceType } });
  }

  return (
    <div className="space-y-3">
      {!only && mayDescribe && (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="evidence-source-type" className="text-sm font-medium">Type of record</label>
          <select
            id="evidence-source-type"
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value)}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            <option value="">Not specified</option>
            {SOURCE_TYPES.map((type) => (
              <option key={type} value={type}>{SOURCE_LABEL[type]}</option>
            ))}
          </select>
        </div>
      )}

      {mayDescribe && <fieldset className="space-y-2 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">How were these files collected?</legend>
        <CollectionFields value={collection} onChange={setCollection} />
        <p className="text-xs text-muted-foreground">
          Fill this in before you choose the files. It is your own statement and is saved with each of them. You can leave it out and add it later.
        </p>
      </fieldset>}

      <label
        className={`flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed p-6 text-center focus-within:border-primary ${
          isDragging ? 'border-primary bg-primary/5' : 'border-muted-foreground/25'
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          take(Array.from(e.dataTransfer.files));
        }}
      >
        <UploadCloud className="h-8 w-8 text-muted-foreground" />
        <span className="font-medium">{only === 'FIR' ? 'Choose the FIR or drop it here' : 'Choose evidence files or drop them here'}</span>
        <span className="text-xs text-muted-foreground">
          {only === 'FIR' ? 'PDF, a photograph or a Word document' : 'PDF, photographs, Word, Excel, CSV, text and JSON, and video or sound from phones and cameras'}
        </span>
        <input
          type="file"
          multiple
          className="sr-only"
          aria-label={only === 'FIR' ? 'FIR file' : 'Evidence files'}
          onChange={(e) => {
            take(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
      </label>

      <FirQuestion files={waiting} sourceType={sourceType} onChange={setWaiting} onSend={() => { setWaiting([]); void send(waiting); }} />

      {entries.map((entry) => (
        <UploadEntry key={entry.key} entry={entry} onConfirmType={mayDescribe ? (type) => confirmType(entry, type) : undefined} />
      ))}
    </div>
  );
}
