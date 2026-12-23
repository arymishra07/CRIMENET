'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { formatIST } from '@/features/cases/lib/format';
import { useCan } from '@/lib/hooks/use-can';
import { useOpinions, useStartChecks, useWriteOpinion } from '../../api/opinions';

/** What forensic experts wrote about the file. An opinion changes no result. */
export function Opinions({ fileId }: { fileId: string }) {
  const mayWrite = useCan('expertOpinion', 'write');
  const opinions = useOpinions(fileId);
  const write = useWriteOpinion(fileId);
  const [text, setText] = useState('');
  const field = useId();
  return (
    <div className="space-y-3 text-sm">
      {opinions.isPending ? <p role="status">Loading...</p> : opinions.isError ? <p role="alert" className="text-destructive">{opinions.error.message}</p> : opinions.data.length === 0 ? (
        <p className="text-muted-foreground">No forensic expert has written about this file.</p>
      ) : (
        <ul className="space-y-3">
          {opinions.data.map((one) => (
            <li key={one.id} className="border-l-2 pl-3">
              <p className="whitespace-pre-wrap break-words">{one.opinion}</p>
              <p className="text-xs text-muted-foreground">{one.author}, {formatIST(one.writtenAt)}</p>
            </li>
          ))}
        </ul>
      )}
      {mayWrite && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            write.mutate(text.trim(), { onSuccess: () => setText('') });
          }}
        >
          <label htmlFor={field} className="font-medium">Your opinion (at least 10 letters)</label>
          <Textarea id={field} value={text} maxLength={5000} onChange={(event) => setText(event.target.value)} />
          <p className="text-xs text-muted-foreground">It is kept as written. To correct it, write another. It decides no result.</p>
          {write.isError && <p role="alert" className="text-destructive">{write.error.message}</p>}
          <Button type="submit" size="sm" disabled={text.trim().length < 10 || write.isPending}>{write.isPending ? 'Saving...' : 'Save opinion'}</Button>
        </form>
      )}
    </div>
  );
}

/** For those who may have the checks made again, such as an analyst. An officer decides on what they find. */
export function StartChecks({ fileId }: { fileId: string }) {
  const allowed = useCan('evidence', 'startCheck');
  const start = useStartChecks(fileId);
  if (!allowed) return null;
  return (
    <div className="space-y-1 text-sm">
      <Button size="sm" variant="outline" disabled={start.isPending} onClick={() => start.mutate()}>Look for copies and file times again</Button>
      {start.isError && <p role="alert" className="text-destructive">{start.error.message}</p>}
      {start.isSuccess && <p role="status">{start.data}</p>}
    </div>
  );
}
