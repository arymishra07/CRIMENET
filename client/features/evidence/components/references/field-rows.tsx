import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { FieldValue } from '../../api/references';

export interface FieldRow { field: string; value: string; page: string }
export const EMPTY_ROW: FieldRow = { field: '', value: '', page: '' };

/** The rows that are filled in, or null while one is filled in only in part. */
export function filledRows(rows: FieldRow[]): FieldValue[] | null {
  const used = rows.map(({ field, value, page }) => ({ field: field.trim(), value: value.trim(), page: page.trim() })).filter(({ field, value, page }) => field || value || page);
  if (used.length === 0 || used.some(({ field, value, page }) => !field || !value || !/^([1-9]\d*)?$/.test(page))) return null;
  return used.map(({ field, value, page }) => ({ field, value, ...(page && { page: Number(page) }) }));
}

export function FieldRows({ legend, rows, onChange }: { legend: string; rows: FieldRow[]; onChange: (rows: FieldRow[]) => void }) {
  const set = (at: number, change: Partial<FieldRow>) => onChange(rows.map((row, i) => (i === at ? { ...row, ...change } : row)));
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium">{legend}</legend>
      {rows.map((row, i) => (
        <div key={i} className="flex flex-wrap gap-2">
          <Input className="w-40" aria-label={`Field ${i + 1}`} placeholder="Field, for example Passport no" value={row.field} maxLength={100} onChange={(event) => set(i, { field: event.target.value })} />
          <Input className="min-w-40 flex-1" aria-label={`Value ${i + 1}`} placeholder="As written in the file" value={row.value} maxLength={500} onChange={(event) => set(i, { value: event.target.value })} />
          <Input className="w-20" aria-label={`Page ${i + 1}, if known`} placeholder="Page" inputMode="numeric" value={row.page} onChange={(event) => set(i, { page: event.target.value })} />
          {rows.length > 1 && <Button type="button" size="sm" variant="outline" aria-label={`Remove field ${i + 1}`} onClick={() => onChange(rows.filter((_, at) => at !== i))}>Remove</Button>}
        </div>
      ))}
      {rows.length < 50 && <Button type="button" size="sm" variant="outline" onClick={() => onChange([...rows, EMPTY_ROW])}>Add a field</Button>}
    </fieldset>
  );
}
