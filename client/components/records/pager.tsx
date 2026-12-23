import { Button } from '@/components/ui/button';
import { count } from '@/lib/ist';

/** `1 to 50 of 5,000 records`, with the way to the others. */
export function Pager({ page, pageSize, total, what, busy, onPage }: {
  page: number;
  pageSize: number;
  total: number;
  what: string;
  busy?: boolean;
  onPage: (page: number) => void;
}) {
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p role="status" className="text-sm tabular-nums">{total === 0 ? `No ${what}` : `${count(first)} to ${count(last)} of ${count(total)} ${what}`}</p>
      {total > pageSize && (
        <div className="flex gap-1.5">
          <Button variant="outline" size="sm" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
          <Button variant="outline" size="sm" disabled={busy || last >= total} onClick={() => onPage(page + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
}
