import type { RefusalReason, RefusedRow } from '../../api/import';
import { count, rowPlace } from './table-words';

const SHOWN = 10;

/** Why rows of a table were left out: each reason with its number, and the first rows by their place in the file. */
export function RefusedRows({ total, reasons = [], rows }: { total: number; reasons?: RefusalReason[]; rows: RefusedRow[] }) {
  if (total === 0) return null;
  const shown = Math.min(rows.length, SHOWN);
  return (
    <div className="space-y-2 text-sm">
      {reasons.length > 0 && (
        <ul className="list-disc space-y-1 pl-5" aria-label="Why rows are left out">
          {reasons.map(({ reason, rows: many }) => <li key={reason}>{count(many, 'row')}: {reason}</li>)}
        </ul>
      )}
      {rows.length > 0 && (
        <details>
          <summary className="cursor-pointer text-primary">Show {total === 1 ? 'this row' : shown === 1 ? 'the first of these rows' : `the first ${shown} of these rows`}</summary>
          <ul className="mt-2 space-y-1 border-l pl-3 text-muted-foreground">
            {rows.slice(0, SHOWN).map((row, at) => <li key={at} className="break-words">{rowPlace({ row: row.rowNumber, page: row.page })}: {row.errors.join(', ')}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
