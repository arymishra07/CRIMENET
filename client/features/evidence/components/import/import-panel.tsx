'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useImportCommit, useImportPreview, type ImportPreview, type ImportType, type Mapping, type TableChoices } from '../../api/import';
import { Columns } from './columns';
import { HowRead } from './how-read';
import { EMPTY_HOLDER, HOLDER_FIELDS, TYPE_LABEL } from './import-fields';
import { ImportResult } from './import-result';
import { PreviewTable } from './preview-table';
import { RefusedRows } from './refused-rows';
import { TableFound } from './table-found';
import { count, rowsWords } from './table-words';

interface ImportPanelProps {
  caseId: string;
  file: { id: string; title: string; importType: ImportType | null; suggestedType?: ImportType };
  onClose: () => void;
}

/** Check how a table is read, then turn its rows into case records. Nothing is saved before "Import". */
export function ImportPanel({ caseId, file, onClose }: ImportPanelProps) {
  const [type, setType] = useState<ImportType | ''>(file.importType ?? file.suggestedType ?? '');
  const [result, setResult] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<TableChoices>({});
  const [mapping, setMapping] = useState<Mapping>({});
  const [changed, setChanged] = useState(false);
  const [country, setCountry] = useState('IN');
  const [holder, setHolder] = useState(EMPTY_HOLDER);
  const [offered, setOffered] = useState(false);
  const preview = useImportPreview(file.id);
  const commit = useImportCommit(caseId, file.id);

  // Sent only when it is not the usual one.
  const foreign = type === 'CDR' && country !== 'IN' ? { country } : {};

  function check(sourceType: ImportType, said: TableChoices, override?: Mapping) {
    preview.mutate(
      { sourceType, ...(override && { mapping: override }), ...foreign, ...said },
      {
        onSuccess: (found) => {
          setResult(found);
          setMapping(override ?? found.profileMatch.suggestedMapping);
          setChanged(false);
          if (found.fileType === 'BANK_STATEMENT') offer(found);
        },
      },
    );
  }

  /** What stands beside the table fills the empty fields only: what the officer typed stays. */
  function offer({ table: { details } }: ImportPreview) {
    const filled = { ...holder };
    for (const { key } of HOLDER_FIELDS) filled[key] ||= details[key] ?? '';
    setOffered(HOLDER_FIELDS.some(({ key }) => details[key] && filled[key] === details[key]));
    setHolder(filled);
  }

  function choose(next: TableChoices, keepsColumns: boolean) {
    if (!type) return;
    // Another sheet has a heading of its own.
    const said = { ...choices, ...(next.sheet !== undefined && { headingRow: undefined }), ...next };
    setChoices(said);
    check(type, said, keepsColumns ? mapping : undefined);
  }

  function startAgain(next: ImportType | '') {
    setType(next);
    setMapping({});
    setChoices({});
    setResult(null);
    preview.reset();
    commit.reset();
  }

  function chooseColumn(field: string, column: string) {
    const next = { ...mapping };
    if (column) next[field] = column;
    else delete next[field];
    setMapping(next);
    setChanged(true);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!type || !result) return;
    const holderAccount = type === 'BANK_STATEMENT' && {
      accountNumber: holder.accountNumber.trim(),
      ifsc: holder.ifsc.trim().toUpperCase(),
      bankName: holder.bankName.trim(),
      ...(holder.holderName.trim() && { holderName: holder.holderName.trim() }),
    };
    // The same sheet and heading that were looked at, also when the server chose them.
    const { sheet, headingRow } = result.table;
    commit.mutate({ sourceType: type, mapping, ...foreign, ...choices, sheet, ...(headingRow !== null && { headingRow }), ...(holderAccount && { holderAccount }) });
  }

  const isBusy = preview.isPending || commit.isPending;
  const isAsked = result?.dates.question && !choices.dateOrder;

  return (
    <section aria-label={`Import ${file.title}`} className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold break-words">Import records from {file.title}</h3>
          <p className="text-sm text-muted-foreground">Check how the table is read. Nothing is saved until you press Import.</p>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>

      {commit.data ? <ImportResult isNew outcome={commit.data} onAnother={() => { startAgain(type); if (type) check(type, {}); }} /> : (
        <form onSubmit={submit} className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            {file.importType === null && (
              <div className="space-y-1">
                <Label htmlFor="import-type">This file holds</Label>
                <NativeSelect id="import-type" value={type} onChange={(e) => startAgain(e.target.value as ImportType | '')}>
                  <NativeSelectOption value="">Choose...</NativeSelectOption>
                  <NativeSelectOption value="CDR">{TYPE_LABEL.CDR}</NativeSelectOption>
                  <NativeSelectOption value="BANK_STATEMENT">{TYPE_LABEL.BANK_STATEMENT}</NativeSelectOption>
                </NativeSelect>
                {file.suggestedType && (
                  <p className="text-xs text-muted-foreground">
                    Looks like {TYPE_LABEL[file.suggestedType].toLowerCase()}, from what is in the file. Check before importing.
                  </p>
                )}
              </div>
            )}
            <Button type="button" variant="outline" disabled={!type || isBusy} onClick={() => type && check(type, choices, result ? mapping : undefined)}>
              {preview.isPending ? 'Checking...' : result ? 'Check again' : 'Check the table'}
            </Button>
          </div>

          {preview.error && <p role="alert" className="text-sm text-destructive">{preview.error.message}</p>}

          {result && type && (
            <>
              <TableFound table={result.table} disabled={isBusy} onChoose={(choice) => choose(choice, false)} />
              {result.table.headingRow !== null && (
                <>
                  <Columns preview={result} mapping={mapping} disabled={isBusy} onChoose={chooseColumn} />
                  <HowRead preview={result} choices={choices} country={country} disabled={isBusy} onChoose={(choice) => choose(choice, true)}
                    onCountry={(next) => { setCountry(next); setChanged(true); }} />

                  <p className="text-sm font-medium">{rowsWords(result)}</p>
                  <RefusedRows total={result.stats.errorRows} reasons={result.stats.reasons} rows={result.stats.errors} />
                  {result.stats.warnings.length > 0 && (
                    <ul className="list-disc space-y-1 pl-5 text-sm" aria-label="Rows to look at">
                      {result.stats.warnings.map(({ warning, rows }) => <li key={warning}>{count(rows, 'row')} can be taken, but look at them: {warning}</li>)}
                    </ul>
                  )}
                  <PreviewTable preview={result} />

                  {type === 'BANK_STATEMENT' && (
                    <fieldset className="grid gap-3 sm:grid-cols-2">
                      <legend className="mb-2 text-sm font-medium">Account this statement belongs to</legend>
                      {offered && <p className="text-sm sm:col-span-2">Filled in from what is written beside the table. Check it against the file.</p>}
                      {HOLDER_FIELDS.map((field) => (
                        <div key={field.key} className="space-y-1">
                          <Label htmlFor={`holder-${field.key}`}>{field.label}</Label>
                          <Input
                            id={`holder-${field.key}`}
                            required={field.required}
                            value={holder[field.key]}
                            onChange={(e) => setHolder({ ...holder, [field.key]: e.target.value })}
                          />
                        </div>
                      ))}
                    </fieldset>
                  )}

                  {commit.error && <p role="alert" className="text-sm text-destructive">{commit.error.message}</p>}
                  {changed && <p className="text-sm">Press “Check again” to see the rows as you have now set them.</p>}
                  {isAsked && <p className="text-sm">Say first how the dates are written.</p>}
                  <Button type="submit" disabled={changed || Boolean(isAsked) || result.stats.validRows === 0 || isBusy}>
                    {commit.isPending ? 'Importing...' : 'Import'}
                  </Button>
                </>
              )}
            </>
          )}
        </form>
      )}
    </section>
  );
}
