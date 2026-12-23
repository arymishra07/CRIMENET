'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, Loader2 } from 'lucide-react';
import { SourceLink } from '@/components/record-source';
import { Meaning } from '@/components/records/answer';
import { LongTable } from '@/components/records/long-table';
import { Pager } from '@/components/records/pager';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ErrorState } from '@/features/cases/components/states';
import { saveCsv } from '@/lib/api/save-csv';
import { count, istDay, istTime } from '@/lib/ist';
import { useTransfers, type AccountRow, type TransferRow, type TransferSide } from '../api/use-money';
import { rupees, TRANSFER_KEYS, transferQuery, transfersAddress, type Choose, type Get, type TransferChoice } from '../lib/words';

const PAGE = 50;
const FILE_LIMIT = 10_000;
const MODES: Record<string, string> = { UPI: 'UPI', IMPS: 'IMPS', NEFT: 'NEFT', RTGS: 'RTGS', ATM: 'Cash machine', CHEQUE: 'Cheque', CARD: 'Card', OTHER: 'Not given' };

const Side = ({ side, instead }: { side: TransferSide | null; instead: string | null }) =>
  side ? <><span className="font-mono text-[13px]">{side.label}</span>{side.bank && <span className="block text-xs text-muted-foreground">{side.bank}</span>}</>
    : <span className={instead ? 'break-words' : 'text-muted-foreground'}>{instead ?? 'Not in the statement'}</span>;

/** Every line of the bank statements, with filter, order and a file for the spreadsheet. */
export function TransferList({ caseId, accounts, get, choose, onOpenFile }: { caseId: string; accounts: AccountRow[]; get: Get; choose: Choose; onOpenFile: (id: string) => void }) {
  const query = transferQuery(get);
  const page = Math.max(1, Number(get('page')) || 1);
  const asked = useTransfers(caseId, { ...query, page: String(page), pageSize: String(PAGE) });
  const save = useMutation({ mutationFn: () => saveCsv('/api/cases/{id}/money/transfers/download', { id: caseId }, query, 'transfers.csv') });
  const [problem, setProblem] = useState('');
  const named = accounts.filter((account) => !account.protected);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next: TransferChoice = Object.fromEntries(TRANSFER_KEYS.map((key) => [key, String(form.get(key) ?? '').trim()]));
    if (next.from && next.to && next.from > next.to) return setProblem('The last day is before the first.');
    if (next.min && next.max && Number(next.min) > Number(next.max)) return setProblem('The smallest amount is larger than the largest.');
    if (next.with && !next.of) return setProblem('Choose the first account too.');
    setProblem('');
    choose(transfersAddress(next));
  };
  const choices = (any: string) => [<NativeSelectOption key="" value="">{any}</NativeSelectOption>, ...named.map((a) => <NativeSelectOption key={a.id} value={a.id}>{a.label}</NativeSelectOption>)];

  return (
    <div className="space-y-4">
      <Meaning>The transfers as they stand in the statements, one line each. A statement often gives the day and no time; then no time is shown.</Meaning>
      {/* The address holds what is chosen; the form starts again from it. */}
      <form key={TRANSFER_KEYS.filter((key) => key !== 'page').map(get).join('|')} onSubmit={submit} className="grid grid-cols-2 items-end gap-3 rounded-xl border bg-card p-3 text-sm sm:grid-cols-3 lg:grid-cols-5">
        <Field label="Account"><NativeSelect name="of" defaultValue={get('of')} className="w-full">{choices('Any account')}</NativeSelect></Field>
        <Field label="With this account"><NativeSelect name="with" defaultValue={get('with')} className="w-full">{choices('Anyone')}</NativeSelect></Field>
        <Field label="Way">
          <NativeSelect name="way" defaultValue={get('way')} className="w-full">
            <NativeSelectOption value="">In and out</NativeSelectOption>
            <NativeSelectOption value="in">Only what came in</NativeSelectOption>
            <NativeSelectOption value="out">Only what went out</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field label="Kind">
          <NativeSelect name="mode" defaultValue={get('mode')} className="w-full">
            <NativeSelectOption value="">Every kind</NativeSelectOption>
            {Object.entries(MODES).map(([value, name]) => <NativeSelectOption key={value} value={value}>{name}</NativeSelectOption>)}
          </NativeSelect>
        </Field>
        <Field label="Order">
          <NativeSelect name="sort" defaultValue={get('sort')} className="w-full">
            <NativeSelectOption value="">Newest first</NativeSelectOption>
            <NativeSelectOption value="oldest">Oldest first</NativeSelectOption>
            <NativeSelectOption value="largest">Largest first</NativeSelectOption>
            <NativeSelectOption value="smallest">Smallest first</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field label="From day"><Input name="from" type="date" defaultValue={get('from')} /></Field>
        <Field label="To day"><Input name="to" type="date" defaultValue={get('to')} /></Field>
        <Field label="From ₹"><Input name="min" type="number" min={0} step="any" defaultValue={get('min')} /></Field>
        <Field label="Up to ₹"><Input name="max" type="number" min={0} step="any" defaultValue={get('max')} /></Field>
        <Field label="Words"><Input name="text" defaultValue={get('text')} placeholder="Name, note, reference" /></Field>
        <div className="col-span-full flex flex-wrap items-center gap-2">
          <Button type="submit">Show</Button>
          {Object.keys(query).length > 0 && <Button type="button" variant="ghost" onClick={() => { setProblem(''); choose(transfersAddress({})); }}>Clear</Button>}
          {problem && <p role="alert" className="text-destructive">{problem}</p>}
          <Button type="button" variant="outline" className="ml-auto" disabled={!asked.data?.total || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? <Loader2 className="animate-spin" /> : <Download />} Download as CSV
          </Button>
        </div>
        {save.error && <p role="alert" className="col-span-full text-destructive">{save.error.message}</p>}
        {asked.data && asked.data.total > FILE_LIMIT && <p role="note" className="col-span-full">A file holds {count(FILE_LIMIT)} lines at most, and these are {count(asked.data.total)}. Choose fewer days for the rest.</p>}
      </form>

      {asked.error ? <ErrorState title="The transfers could not be loaded." message={asked.error.message} onRetry={() => void asked.refetch()} />
        : !asked.data ? <p role="status" className="text-sm text-muted-foreground">Reading the transfers...</p>
          : (
            <>
              <Pager page={page} pageSize={PAGE} total={asked.data.total} what="transfers" busy={asked.isPlaceholderData} onPage={(next) => choose({ page: next > 1 ? String(next) : null })} />
              {asked.data.rows.length === 0 ? <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">No transfer fits this choice.</p> : (
                <LongTable<TransferRow> label="Transfers" rows={asked.data.rows} keyOf={(r) => r.id} columns={[
                  { head: 'Time', cell: (r) => <span className="whitespace-nowrap tabular-nums">{r.hasTime ? istTime(r.at) : istDay(r.at)}</span> },
                  { head: 'From', cell: (r) => <Side side={r.from} instead={r.otherParty} /> },
                  { head: 'To', cell: (r) => <Side side={r.to} instead={r.otherParty} /> },
                  { head: 'Amount', figure: true, cell: (r) => <span className="font-medium whitespace-nowrap">{rupees(r.amount, r.currency)}</span> },
                  { head: 'Kind', cell: (r) => MODES[r.mode] ?? r.mode },
                  { head: 'Note of the bank', cell: (r) => <span className="break-words">{[r.narration, r.reference].filter(Boolean).join(' · ')}</span> },
                  { head: 'File', cell: (r) => <SourceLink source={r.source} onOpen={onOpenFile} /> },
                ]} />
              )}
            </>
          )}
    </div>
  );
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="grid min-w-0 gap-1"><span className="text-muted-foreground">{label}</span>{children}</label>
);
