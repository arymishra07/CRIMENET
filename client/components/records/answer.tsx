import type { ReactNode } from 'react';
import { ErrorState } from '@/features/cases/components/states';
import { count } from '@/lib/ist';

interface Asked<Data> {
  data?: Data;
  isPending: boolean;
  error: Error | null;
  refetch: () => unknown;
}

/** What an answer means and what it does not mean stands before it, not in small print behind it. */
export const Meaning = ({ children }: { children: ReactNode }) => <p className="max-w-[80ch] text-sm text-muted-foreground">{children}</p>;

/** Loading, a refusal and "nothing found" look different from an answer. */
export function Answer<Row>({ asked, empty, children }: {
  asked: Asked<{ rows: Row[]; truncated: boolean }>;
  empty: string;
  children: (rows: Row[]) => ReactNode;
}) {
  if (asked.error) return <ErrorState title="This could not be worked out." message={asked.error.message} onRetry={() => void asked.refetch()} />;
  if (asked.isPending || !asked.data) return <p role="status" className="py-6 text-sm text-muted-foreground">Reading the records...</p>;
  const { rows, truncated } = asked.data;
  if (rows.length === 0) return <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="space-y-2">
      {truncated && <p role="note" className="text-sm">Only the first {count(rows.length)} are here. Choose fewer days to see the others.</p>}
      {children(rows)}
    </div>
  );
}
