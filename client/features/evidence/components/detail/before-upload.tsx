'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/lib/hooks/use-can';
import { useExplainTimes, useFileTimes, useStateCollection, type FileTimes } from '../../api/file-times';
import { CollectionFields, collectionOf, NOTHING_STATED } from '../upload/collection-fields';

const ORIGIN = { FILE: 'The file', OFFICER: 'Officer', SERVER: 'This server' };
const MARK: Record<Exclude<FileTimes['mark']['state'], 'NOT_EXPLAINED'>, string> = {
  EXPLAINED: 'Explained by an officer.',
  NOTHING_OPEN: 'Nothing here needs an explanation.',
  NOT_KNOWN: 'The times in the file are not known, so it is not known whether something needs an explanation.',
};

export function GapMark({ mark }: { mark: FileTimes['mark'] }) {
  if (mark.state !== 'NOT_EXPLAINED') return <p className="text-sm">{MARK[mark.state]}</p>;
  return (
    <div className="rounded-md border border-attention p-3 text-sm">
      <p className="font-medium">Gap not explained</p>
      {mark.open.map(({ code, text }) => <p key={code}>{text}</p>)}
      <p className="text-xs text-muted-foreground">The file is not locked. This says what is not known, and nothing about the file itself.</p>
    </div>
  );
}

function Explain({ fileId }: { fileId: string }) {
  const [text, setText] = useState('');
  const explain = useExplainTimes(fileId);
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        explain.mutate({ explanation: text.trim() }, { onSuccess: () => setText('') });
      }}
    >
      <label className="block space-y-1 text-sm">
        <span>What explains this?</span>
        <Textarea rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <Button size="sm" type="submit" disabled={text.trim().length < 5 || explain.isPending}>{explain.isPending ? 'Saving...' : 'Save explanation'}</Button>
      {explain.error && <p role="alert" className="text-sm text-destructive">{explain.error.message}</p>}
    </form>
  );
}

function StateCollection({ fileId, again }: { fileId: string; again: boolean }) {
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState(NOTHING_STATED);
  const send = useStateCollection(fileId);
  const stated = collectionOf(fields);
  if (!open) {
    return <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{again ? 'State the collection again' : 'State how it was collected'}</Button>;
  }
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (stated) send.mutate(stated, { onSuccess: () => { setOpen(false); setFields(NOTHING_STATED); } });
      }}
    >
      <CollectionFields value={fields} onChange={setFields} />
      <p className="text-xs text-muted-foreground">Your own statement, saved with your name. {again && 'The earlier one stays on record.'}</p>
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={!stated || send.isPending}>{send.isPending ? 'Saving...' : 'Save statement'}</Button>
        <Button size="sm" type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      {send.error && <p role="alert" className="text-sm text-destructive">{send.error.message}</p>}
    </form>
  );
}

/** The time between a file's making and its upload: who says what, the gap in words, and what an officer adds. */
export function BeforeUpload({ fileId, justSent = false }: { fileId: string; justSent?: boolean }) {
  const times = useFileTimes(fileId, { waitForReading: justSent });
  const allowed = useCan('evidence', 'upload');
  if (times.isPending) return <p role="status" className="text-sm">Looking at the times...</p>;
  if (times.error) {
    return (
      <p className="text-sm text-destructive">
        The time before upload could not be loaded. <button type="button" className="underline" onClick={() => void times.refetch()}>Try again</button>
      </p>
    );
  }
  const { lines, mark, note, collections } = times.data;
  return (
    <div className="space-y-3">
      <GapMark mark={mark} />
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        {lines.map(({ origin, text }, index) => (
          <div key={text} className="contents">
            <dt className="text-muted-foreground">{lines[index - 1]?.origin === origin ? '' : ORIGIN[origin]}</dt>
            <dd className="break-words">{text}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">{note}</p>
      {allowed && mark.state === 'NOT_EXPLAINED' && <Explain fileId={fileId} />}
      {allowed && <StateCollection fileId={fileId} again={collections.length > 0} />}
    </div>
  );
}
