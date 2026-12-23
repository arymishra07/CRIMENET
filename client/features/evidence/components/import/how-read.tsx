import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import type { DateOrder, FirstNumber, ImportPreview, TableChoices } from '../../api/import';
import { COUNTRY_CHOICES } from './import-fields';

const QUESTION = {
  MONTH_FIRST: (example: string | null) => `Some dates of this table can only be read with the month first${example ? `, such as ${example}` : ''}. Say how its dates are written. All of them are then read the same way.`,
  MIXED: (example: string | null) => `The dates of this table are not all written the same way: ${example ?? 'some'} can only be month first, others only day first. Say how they are written. A date that does not fit is refused, not guessed.`,
};

/** How dates and numbers are to be understood, where the table itself does not say. */
export function HowRead({ preview, choices, country, disabled, onChoose, onCountry }: {
  preview: ImportPreview; choices: TableChoices; country: string; disabled: boolean;
  onChoose: (choice: Pick<TableChoices, 'dateOrder' | 'firstNumber'>) => void; onCountry: (country: string) => void;
}) {
  const { dates, fileType, firstNumber } = preview;
  const isAsked = dates.question !== null && !choices.dateOrder;
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className={`space-y-1 ${isAsked ? 'w-full rounded-md border border-attention p-3' : ''}`}>
        {dates.question && <p id="date-question" className="text-sm">{QUESTION[dates.question](dates.example)}</p>}
        <Label htmlFor="import-dates">Dates are written</Label>
        <NativeSelect id="import-dates" disabled={disabled} value={isAsked ? '' : choices.dateOrder ?? dates.order} aria-describedby={dates.question ? 'date-question' : undefined}
          onChange={(e) => e.target.value && onChoose({ dateOrder: e.target.value as DateOrder })}>
          {isAsked && <NativeSelectOption value="">Choose...</NativeSelectOption>}
          <NativeSelectOption value="DMY">Day first (25/04/2026)</NativeSelectOption>
          <NativeSelectOption value="MDY">Month first (04/25/2026)</NativeSelectOption>
        </NativeSelect>
      </div>
      {fileType === 'CDR' && (
        <>
          <div className="space-y-1">
            <Label htmlFor="import-first">The first number of a row is</Label>
            <NativeSelect id="import-first" disabled={disabled} value={choices.firstNumber ?? firstNumber ?? 'CALLER'} onChange={(e) => onChoose({ firstNumber: e.target.value as FirstNumber })}>
              <NativeSelectOption value="CALLER">who called</NativeSelectOption>
              <NativeSelectOption value="SUBSCRIBER">the phone this list belongs to</NativeSelectOption>
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="import-country">Numbers without a country code are from</Label>
            <NativeSelect id="import-country" disabled={disabled} value={country} onChange={(e) => onCountry(e.target.value)}>
              {COUNTRY_CHOICES.map(({ key, label }) => <NativeSelectOption key={key} value={key}>{label}</NativeSelectOption>)}
            </NativeSelect>
          </div>
        </>
      )}
      {dates.swapped && <p className="w-full rounded-md border border-attention p-3 text-sm">Excel has probably swapped day and month in some rows, when the file was opened in it before. Compare the dates below with the statement on paper, or ask for the file as it was sent.</p>}
      <p className="w-full text-xs text-muted-foreground">Times are read as Indian time{fileType === 'CDR' ? ' unless the file has a column that names another zone' : ''}.</p>
    </div>
  );
}
