'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, Loader2 } from 'lucide-react';
import { SourceLink } from '@/components/record-source';
import { Meaning } from '@/components/records/answer';
import { Pager } from '@/components/records/pager';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ErrorState } from '@/features/cases/components/states';
import { saveCsv } from '@/lib/api/save-csv';
import { count, istTime, lengthOfTime } from '@/lib/ist';
import { LongTable, type Column } from '@/components/records/long-table';
import { useCalls, type CallRow } from '../api/use-cdr';
import { callQuery, callsAddress, towerName, type CallChoice, type Choose, type Get } from '../lib/choices';

const PAGE = 50;
const FILE_LIMIT = 10_000;
const KINDS: Record<CallRow['kind'], string> = { call: 'Call', message: 'Text message', data: 'Data session', other: 'Call, kind not given' };
const FIELDS = ['of', 'other', 'way', 'kind', 'from', 'to', 'night', 'cell', 'circle', 'sort'] as const;

/** Every line of the call records, with filter, order and a file for the spreadsheet. */
export function CallList({ caseId, get, choose, onOpenFile }: { caseId: string; get: Get; choose: Choose; onOpenFile: (id: string) => void }) {
  const query = callQuery(get);
  const page = Math.max(1, Number(get('page')) || 1);
  const asked = useCalls(caseId, { ...query, page: String(page), pageSize: String(PAGE) });
  const save = useMutation({ mutationFn: () => saveCsv('/api/cases/{caseId}/cdr/calls/download', { caseId }, query, 'calls.csv') });
  const [problem, setProblem] = useState('');
  const of = get('of');

  const columns: Column<CallRow>[] = [
    { head: 'Time', cell: (r) => <span className="whitespace-nowrap tabular-nums">{istTime(r.at)}</span> },
    { head: 'From', cell: (r) => <span className="font-mono text-[13px]">{r.caller ?? 'Protected number'}</span> },
    { head: 'To', cell: (r) => <span className="font-mono text-[13px]">{r.callee ?? 'Protected number'}</span> },
    { head: 'Kind', cell: (r) => KINDS[r.kind] },
    { head: 'Length', figure: true, cell: (r) => (r.kind === 'message' ? '' : r.seconds === null ? 'Not recorded' : lengthOfTime(r.seconds)) },
    ...(of ? [{ head: 'Tower', cell: (r: CallRow) => <span className="break-all">{towerName(r)}</span> }] : []),
    { head: 'File', cell: (r) => <SourceLink source={r.source} onOpen={onOpenFile} /> },
  ];

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next: CallChoice = Object.fromEntries(FIELDS.map((key) => [key, String(form.get(key) ?? '').trim()]));
    if (next.from && next.to && next.from >= next.to) return setProblem('The end is before the start.');
    if (next.other && !next.of) return setProblem('Give the first number too.');
    setProblem('');
    choose(callsAddress(next));
  };

  return (
    <div className="space-y-4">
      <Meaning>The records as they stand in the files, one line each. Choose a number to see the tower of each call as well; who was at a tower is asked under A place and time.</Meaning>
      {/* The address holds what is chosen; the form starts again from it. */}
      <form key={FIELDS.map(get).join('|')} onSubmit={submit} className="grid grid-cols-2 items-end gap-3 rounded-xl border bg-card p-3 text-sm sm:grid-cols-3 lg:grid-cols-4">
        <Field label="Number"><Input name="of" defaultValue={of} placeholder="Any number" /></Field>
        <Field label="With this number"><Input name="other" defaultValue={get('other')} placeholder="Anyone" /></Field>
        <Field label="Way">
          <NativeSelect name="way" defaultValue={get('way')} className="w-full">
            <NativeSelectOption value="">Made and received</NativeSelectOption>
            <NativeSelectOption value="made">Only made by the number</NativeSelectOption>
            <NativeSelectOption value="received">Only received by it</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field label="Kind">
          <NativeSelect name="kind" defaultValue={get('kind')} className="w-full">
            <NativeSelectOption value="">Calls, messages, data</NativeSelectOption>
            <NativeSelectOption value="call">Calls</NativeSelectOption>
            <NativeSelectOption value="message">Text messages</NativeSelectOption>
            <NativeSelectOption value="data">Data sessions</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field label="From (Indian time)"><Input name="from" type="datetime-local" defaultValue={get('from')} /></Field>
        <Field label="Until"><Input name="to" type="datetime-local" defaultValue={get('to')} /></Field>
        <Field label="Time of day">
          <NativeSelect name="night" defaultValue={get('night')} className="w-full">
            <NativeSelectOption value="">Day and night</NativeSelectOption>
            <NativeSelectOption value="true">Night, 22:00 to 06:00 Indian time</NativeSelectOption>
            <NativeSelectOption value="false">Day, 06:00 to 22:00 Indian time</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field label="Order">
          <NativeSelect name="sort" defaultValue={get('sort')} className="w-full">
            <NativeSelectOption value="">Newest first</NativeSelectOption>
            <NativeSelectOption value="oldest">Oldest first</NativeSelectOption>
            <NativeSelectOption value="longest">Longest first</NativeSelectOption>
          </NativeSelect>
        </Field>
        {(['cell', 'circle'] as const).filter(get).map((key) => (
          <Field key={key} label={key === 'cell' ? 'Tower' : 'Roaming circle'}><Input name={key} defaultValue={get(key)} /></Field>
        ))}
        <div className="col-span-full flex flex-wrap items-center gap-2">
          <Button type="submit">Show</Button>
          {Object.keys(query).length > 0 && <Button type="button" variant="ghost" onClick={() => { setProblem(''); choose(callsAddress({})); }}>Clear</Button>}
          {problem && <p role="alert" className="text-destructive">{problem}</p>}
          <Button type="button" variant="outline" className="ml-auto" disabled={!asked.data?.total || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? <Loader2 className="animate-spin" /> : <Download />} Download as CSV
          </Button>
        </div>
        {save.error && <p role="alert" className="col-span-full text-destructive">{save.error.message}</p>}
        {asked.data && asked.data.total > FILE_LIMIT && (
          <p role="note" className="col-span-full">A file holds {count(FILE_LIMIT)} lines at most, and these are {count(asked.data.total)}. Choose fewer days for the rest.</p>
        )}
      </form>

      {asked.error ? <ErrorState title="The records could not be loaded." message={asked.error.message} onRetry={() => void asked.refetch()} />
        : !asked.data ? <p role="status" className="text-sm text-muted-foreground">Reading the records...</p>
          : (
            <>
              <Pager page={page} pageSize={PAGE} total={asked.data.total} what="records" busy={asked.isPlaceholderData} onPage={(next) => choose({ page: next > 1 ? String(next) : null })} />
              {asked.data.rows.length > 0 ? <LongTable label="Calls and messages" rows={asked.data.rows} keyOf={(r) => r.id} columns={columns} />
                : <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">No record fits this choice.</p>}
            </>
          )}
    </div>
  );
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="grid min-w-0 gap-1"><span className="text-muted-foreground">{label}</span>{children}</label>
);
