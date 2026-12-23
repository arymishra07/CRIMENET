'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCan } from '@/lib/hooks/use-can';
import { useUnlock } from '../../api/file';

/** A PDF that opens only with a password, as banks send their statements. */
export function LockedPdf({ fileId }: { fileId: string }) {
  const [password, setPassword] = useState('');
  const unlock = useUnlock(fileId);
  const allowed = useCan('evidence', 'upload');

  function submit(event: FormEvent) {
    event.preventDefault();
    unlock.mutate(password);
    setPassword('');
  }

  return (
    <div className="space-y-3 rounded-md border border-attention p-3 text-sm">
      <p>This PDF is locked with a password, so nothing could be read from it.</p>
      {unlock.isSuccess ? (
        <p role="status">The password was right. The file is being read now. Open it again in a moment.</p>
      ) : allowed && (
        <form onSubmit={submit} autoComplete="off" className="space-y-2">
          <Label htmlFor="pdf-password">Password of the file</Label>
          <div className="flex flex-wrap gap-2">
            <Input id="pdf-password" type="password" autoComplete="off" required maxLength={200} className="w-60 max-w-full" value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="pdf-password-note" />
            <Button type="submit" variant="outline" disabled={unlock.isPending || !password}>{unlock.isPending ? 'Opening...' : 'Open and read'}</Button>
          </div>
          <p id="pdf-password-note" className="text-xs text-muted-foreground">Used once and not kept. A copy without the lock is made for reading; the file as it was received stays as it is.</p>
        </form>
      )}
      {unlock.error && <p role="alert" className="text-destructive">{unlock.error.message}</p>}
    </div>
  );
}
