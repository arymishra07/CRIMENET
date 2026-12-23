import type { UseQueryResult } from '@tanstack/react-query';
import { Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

/** Loading, failure and emptiness for one list; the rows only when there are some. */
export function ListState<T>({
  query,
  empty,
  children,
}: {
  query: UseQueryResult<T[]>;
  empty: string;
  children: (rows: T[]) => React.ReactNode;
}) {
  if (query.isPending) return <Skeleton aria-label="Loading" className="h-24 w-full" />;
  if (query.isError) {
    return (
      <div role="alert" className="space-y-2 border-l-2 border-threat pl-3 text-sm">
        <p>Could not load this list: {query.error.message}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Try again</Button>
      </div>
    );
  }
  if (query.data.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card/60 px-6 py-12 text-center">
        <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
          <Inbox className="size-6" />
        </span>
        <p className="text-sm text-muted-foreground">{empty}</p>
      </div>
    );
  }
  return <>{children(query.data)}</>;
}
