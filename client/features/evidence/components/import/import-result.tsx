import { Button } from '@/components/ui/button';
import type { ImportedPart, ImportOutcome } from '../../api/import';
import { RefusedRows } from './refused-rows';
import { partWords } from './table-words';

/** Imports of older versions kept no parts. They took in the first sheet only. */
const partsOf = ({ parts, inserted, skipped, errorRows }: ImportOutcome): ImportedPart[] =>
  parts ?? [{ sheet: '', headingRow: 0, rowsAbove: 0, inserted, skipped, refusedRows: errorRows.length }];

/** What was taken in from a table and what was left out, sheet by sheet. `isNew`: right after an import, which only its own sheet is told of. */
export function ImportResult({ outcome, onAnother, isNew = false }: { outcome: ImportOutcome; onAnother?: () => void; isNew?: boolean }) {
  const { errorRows, otherSheets = [], byItself } = outcome;
  const parts = partsOf(outcome);
  const isOnly = parts.length === 1 && otherSheets.length === 0;
  return (
    <div role={isNew ? 'status' : undefined} className="space-y-3 text-sm">
      {byItself && <p>The program took these rows in by itself, because nothing about this table was unclear.</p>}
      {(isNew ? parts.slice(-1) : parts).map((part) => (
        <div key={part.sheet} className="space-y-2 rounded-md border p-3">
          <p className="font-medium">{partWords(part, isOnly)}</p>
          <RefusedRows total={part.refusedRows} reasons={part.reasons} rows={errorRows.filter(({ sheet }) => !sheet || sheet === part.sheet)} />
        </div>
      ))}
      {otherSheets.length > 0 && <p>Not imported: {otherSheets.length === 1 ? 'sheet' : 'sheets'} {otherSheets.join(', ')}.</p>}
      {onAnother && otherSheets.length > 0 && <Button type="button" size="sm" variant="outline" onClick={onAnother}>Import another sheet</Button>}
    </div>
  );
}
