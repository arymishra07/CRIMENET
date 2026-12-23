'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/lib/hooks/use-can';
import { useOriginal } from '../../api/original';

/** Apart from exports: this file is not redacted. */
export function OriginalDownload({ fileId, fileName }: { fileId: string; fileName: string }) {
  const allowed = useCan('evidence', 'downloadOriginal');
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const original = useOriginal(fileId, fileName);
  const field = useId();
  if (!allowed) return <p className="text-xs text-muted-foreground">Your role may not download original files.</p>;
  if (!open) {
    return (
      <div className="space-y-2">
        {original.isSuccess && <p role="status" className="text-sm">The original was downloaded.</p>}
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Download the original</Button>
      </div>
    );
  }
  return (
    <form
      className="space-y-2 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        original.mutate(reason.trim(), { onSuccess: () => (setOpen(false), setReason('')) });
      }}
    >
      <p>The original is not redacted: names and numbers of protected persons can be read in it. Your name and the reason go into the audit log.</p>
      <label htmlFor={field} className="font-medium">Why the original is needed (at least 10 letters)</label>
      <Textarea id={field} value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={reason.trim().length < 10 || original.isPending}>{original.isPending ? 'Downloading' : 'Download'}</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      {original.error && <p role="alert" className="text-destructive">{original.error.message}</p>}
    </form>
  );
}
