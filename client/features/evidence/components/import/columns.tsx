import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import type { ImportPreview, Mapping } from '../../api/import';
import { IMPORT_FIELDS } from './import-fields';

/** Which column holds which value. A column is named by its heading and its first value. */
export function Columns({ preview, mapping, disabled, onChoose }: { preview: ImportPreview; mapping: Mapping; disabled: boolean; onChoose: (field: string, column: string) => void }) {
  const { columns, fileType, profileMatch } = preview;
  const taken = Object.values(mapping);
  const left = columns.filter(({ key }) => !taken.includes(key));
  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <legend className="mb-2 text-sm font-medium">Columns</legend>
      {profileMatch.needsMapping && <p className="text-sm">Not all columns were recognised. Choose which column holds each value.</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {IMPORT_FIELDS[fileType].map((field) => (
          <div key={field.key} className="min-w-0 space-y-1">
            <Label htmlFor={`map-${field.key}`}>{field.label}</Label>
            <NativeSelect id={`map-${field.key}`} className="max-w-full" value={mapping[field.key] ?? ''} onChange={(e) => onChoose(field.key, e.target.value)}>
              <NativeSelectOption value="">Not in this file</NativeSelectOption>
              {columns.map(({ key, label, samples }) => <NativeSelectOption key={key} value={key}>{label}{samples[0] ? ` (${samples[0]})` : ''}</NativeSelectOption>)}
            </NativeSelect>
          </div>
        ))}
      </div>
      {left.length > 0 && <p className="text-xs break-words text-muted-foreground">Columns that are not taken: {left.map(({ label }) => label).join(', ')}.</p>}
    </fieldset>
  );
}
