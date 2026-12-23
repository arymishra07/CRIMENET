import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import type { TableChoices, TableView } from '../../api/import';
import { count, headingWords, rowPlace } from './table-words';

const DETAILS = [
  ['accountNumber', 'Account number'], ['holderName', 'Holder'], ['bankName', 'Bank'], ['ifsc', 'IFSC'], ['phone', 'Phone of this list'],
] as const;

function Above({ above, details }: Pick<TableView, 'above' | 'details'>) {
  const known = DETAILS.filter(([key]) => details[key]);
  const period = [details.from, details.to].filter(Boolean).join(' to ');
  if (above.length === 0 && known.length === 0 && !period) return null;
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm">
      <p className="font-medium">Written beside the table</p>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        {known.map(([key, label]) => (
          <div key={key} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words">{details[key]}</dd>
          </div>
        ))}
        {period && <><dt className="text-muted-foreground">Period</dt><dd>{period}</dd></>}
      </dl>
      {above.length > 0 && (
        <details>
          <summary className="cursor-pointer text-primary">Show the lines above the table</summary>
          <ul className="mt-2 space-y-1 border-l pl-3 text-muted-foreground">{above.map((line, at) => <li key={at} className="break-words">{line}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

/** Which sheet and which row the table was found in. Both can be set right. */
export function TableFound({ table, disabled, onChoose }: { table: TableView; disabled: boolean; onChoose: (choice: Pick<TableChoices, 'sheet' | 'headingRow'>) => void }) {
  const { sheets, sheet, headingRow, firstRows, notes } = table;
  const others = sheets.filter((one, at) => at !== sheet && one.rows !== 0);
  const isListed = headingRow === null || headingRow === 0 || firstRows.some(({ row }) => row === headingRow);
  return (
    <div className="space-y-3">
      {sheets.length > 1 && (
        <div className="space-y-1">
          <Label htmlFor="import-sheet">Sheet</Label>
          <NativeSelect id="import-sheet" className="max-w-full" disabled={disabled} value={sheet} onChange={(e) => onChoose({ sheet: Number(e.target.value) })}>
            {sheets.map(({ name, hidden, rows }, at) => (
              <NativeSelectOption key={at} value={at}>{name} ({rows === null ? 'rows not counted' : count(rows, 'row')}{hidden ? ', hidden' : ''})</NativeSelectOption>
            ))}
          </NativeSelect>
          {others.length > 0 && <p className="text-xs text-muted-foreground">One sheet is imported at a time. Not part of this import: {others.map(({ name }) => name).join(', ')}.</p>}
        </div>
      )}
      <p role={headingRow === null ? 'alert' : undefined} className="text-sm">{headingWords(table)}</p>
      <div className="space-y-1">
        <Label htmlFor="import-heading">Row with the headings</Label>
        <NativeSelect id="import-heading" className="max-w-full" disabled={disabled} value={headingRow ?? ''} onChange={(e) => e.target.value !== '' && onChoose({ headingRow: Number(e.target.value) })}>
          {headingRow === null && <NativeSelectOption value="">Choose...</NativeSelectOption>}
          {!isListed && <NativeSelectOption value={headingRow}>Row {headingRow}</NativeSelectOption>}
          {firstRows.map((row, at) => <NativeSelectOption key={at} value={row.row}>{rowPlace(row)}: {row.cells.filter(Boolean).join(' | ').slice(0, 90)}</NativeSelectOption>)}
          <NativeSelectOption value={0}>The table has no headings</NativeSelectOption>
        </NativeSelect>
      </div>
      {notes.map((note) => <p key={note} className="text-sm">{note}</p>)}
      <Above {...table} />
    </div>
  );
}
