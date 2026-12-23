'use client';

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { Button } from '@/components/ui/button';
import { usePageImage } from '../../api/file';

export interface PageViewHandle {
  open: (page: number) => void;
}

/**
 * Shows the file as the server draws it: a picture carrying the viewer's name, never the file itself.
 * `waiting`: an FIR that has no case yet.
 * `startAt` is the page a finding came from; null when it came from a finding that records none.
 */
export function PageView({ fileId, title, paged, startAt, waiting, ref }: { fileId: string; title: string; paged: boolean; waiting?: boolean; startAt?: number | null; ref?: Ref<PageViewHandle> }) {
  const view = usePageImage(fileId, waiting);
  // The last page shown stays up when the next one is refused.
  const [shown, setShown] = useState<typeof view.data>(undefined);
  const box = useRef<HTMLDivElement>(null);
  const url = useMemo(() => (shown ? URL.createObjectURL(shown.image) : null), [shown]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const page = shown?.page ?? startAt ?? 1;
  const total = shown?.totalPages ?? null;
  const open = (wanted: number) => view.mutate(wanted, { onSuccess: setShown });
  useImperativeHandle(ref, () => ({
    open: (wanted) => {
      box.current?.scrollIntoView({ block: 'nearest' });
      open(wanted);
    },
  }));
  const unplaced = startAt === null && paged;
  const label = url ? 'Reload page' : unplaced ? 'View from the first page' : startAt && startAt > 1 ? `View page ${startAt}` : 'View file';

  return (
    <div ref={box} className="space-y-2">
      {unplaced && <p className="text-sm">No exact page is recorded for this source. Look for it in the file.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={view.isPending} onClick={() => open(page)}>
          {view.isPending ? 'Opening...' : label}
        </Button>
        {paged && url && (
          <>
            <Button size="sm" variant="outline" disabled={view.isPending || page <= 1} onClick={() => open(page - 1)}>Previous page</Button>
            <Button size="sm" variant="outline" disabled={view.isPending || (total !== null && page >= total)} onClick={() => open(page + 1)}>Next page</Button>
            <span className="text-sm text-muted-foreground">
              Page {page}{total === null ? ' (number of pages not known)' : ` of ${total}`}
            </span>
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground">Every view is recorded and the picture carries your name.</p>
      {view.error && <p role="alert" className="text-sm text-destructive">{view.error.message}</p>}
      {/* eslint-disable-next-line @next/next/no-img-element -- a blob made in the browser */}
      {url && <img src={url} alt={`Page ${page} of ${title}`} className="w-full rounded-md border bg-white" />}
    </div>
  );
}
