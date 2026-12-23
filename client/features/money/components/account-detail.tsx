'use client';

import { useState } from 'react';
import { ArrowRight, Download } from 'lucide-react';
import { SourceLink } from '@/components/record-source';
import { Meaning } from '@/components/records/answer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ErrorState } from '@/features/cases/components/states';
import { saveFile } from '@/lib/api/save-csv';
import { hasNoWarrant, NOT_CHECKED, warrantNotChecked } from '@/lib/api/warrant';
import { useCan } from '@/lib/hooks/use-can';
import { count, istDayOrTime, some } from '@/lib/ist';
import { useSigns, useTrails, useWatchList, type AccountRow } from '../api/use-money';
import { rupees, signInWords, transfersAddress, type Choose, type Get } from '../lib/words';

const WAYS_SHOWN = 20;
const STEPS = [1, 2, 3, 4, 5, 6, 7, 8];

export function AccountDetail({ caseId, account, nameOf, handles, get, choose, onOpenFile }: {
  caseId: string;
  account: AccountRow;
  nameOf: (id: string) => string;
  handles: string[];
  get: Get;
  choose: Choose;
  onOpenFile: (evidenceId: string) => void;
}) {
  const signs = useSigns(caseId, account.id);
  const watchList = useWatchList(caseId);
  const mayExport = useCan('case', 'export', caseId);

  return (
    <section aria-label={`Account ${account.label}`} className="min-w-0 space-y-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold"><span className="font-mono">{account.label}</span>{account.bank && <span className="ml-2 text-sm font-normal text-muted-foreground">{account.bank}</span>}</h2>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => choose(transfersAddress({ of: account.id }))}>Show its {some(account.transfers, 'transfer')}</Button>
            {mayExport && (
              <Button variant="outline" size="sm" disabled={watchList.isPending} onClick={() => watchList.mutate(account.id, { onSuccess: (list) => saveFile('watch-list.csv', list.csv) })}>
                <Download /> Export watch list
              </Button>
            )}
          </div>
        </div>
        {watchList.error && (
          <p role="alert" className="text-sm text-destructive">
            {hasNoWarrant(watchList.error) ? 'Nothing was written. A watch list for the bank needs a warrant for financial records, and none is recorded in your name on this case. Ask the station head or the supervisor.'
              : warrantNotChecked(watchList.error) ? NOT_CHECKED : watchList.error.message}
          </p>
        )}
        <dl className="grid gap-px overflow-hidden rounded-lg border bg-border text-sm sm:grid-cols-4">
          {([['Came in', rupees(account.moneyIn)], ['Went out', rupees(account.moneyOut)], ['First transfer', istDayOrTime(account.firstAt)], ['Last transfer', istDayOrTime(account.lastAt)]] as const).map(([name, value]) => (
            <div key={name} className="bg-card px-3 py-2"><dt className="text-muted-foreground">{name}</dt><dd className="font-medium tabular-nums">{value}</dd></div>
          ))}
        </dl>
        <p className="text-sm break-all text-muted-foreground">{handles.length > 0 ? `UPI handles: ${handles.join(', ')}` : 'No UPI handle is recorded for this account.'}</p>
      </div>

      <section aria-label="Signs to check" className="space-y-2">
        <h3 className="text-sm font-semibold">Signs to check</h3>
        <Meaning>What banks look at when they search for accounts that only pass money on. Each sign can have an innocent reason, and none says that somebody did wrong.</Meaning>
        {signs.error ? <ErrorState title="The signs could not be worked out." message={signs.error.message} onRetry={() => void signs.refetch()} />
          : !signs.data ? <p role="status" className="text-sm text-muted-foreground">Reading the transfers...</p>
            : signs.data.firedRules.length === 0 ? <p className="text-sm">None of the signs is met.</p>
              : <ul className="list-disc space-y-1 pl-5 text-sm">{signs.data.firedRules.map((rule) => <li key={rule.rule}>{signInWords(rule)}</li>)}</ul>}
      </section>

      <Ways caseId={caseId} account={account} nameOf={nameOf} get={get} choose={choose} onOpenFile={onOpenFile} />
    </section>
  );
}

function Ways({ caseId, account, nameOf, get, choose, onOpenFile }: Pick<Parameters<typeof AccountDetail>[0], 'caseId' | 'account' | 'nameOf' | 'get' | 'choose' | 'onOpenFile'>) {
  const steps = STEPS.includes(Number(get('steps'))) ? Number(get('steps')) : 4;
  const least = Math.max(0, Number(get('least')) || 0);
  const found = useTrails(caseId, account.id, steps, least);
  const [shown, setShown] = useState(WAYS_SHOWN);
  const ways = found.data?.trails ?? [];
  const takeLeast = (typed: string) => { if (Number(typed) >= 0) choose({ least: Number(typed) > 0 ? String(Number(typed)) : null }); };

  return (
    <section aria-label="Where the money went" className="space-y-2">
      <h3 className="text-sm font-semibold">Where the money went</h3>
      <Meaning>Transfers that follow each other: from this account to a second, and later from there to a third. The order fits; that it was the same money is not proven.</Meaning>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label className="flex items-center gap-2">Follow up to
          <NativeSelect value={String(steps)} onChange={(event) => choose({ steps: event.target.value === '4' ? null : event.target.value })}>
            {STEPS.map((n) => <NativeSelectOption key={n} value={String(n)}>{some(n, 'step')}</NativeSelectOption>)}
          </NativeSelect>
        </label>
        <label className="flex items-center gap-2">only amounts from ₹
          <Input key={least} type="number" min={0} defaultValue={least || ''} placeholder="0" className="w-28" onBlur={(event) => takeLeast(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') takeLeast(event.currentTarget.value); }} />
        </label>
      </div>
      {found.error ? <ErrorState title="The transfers could not be followed." message={found.error.message} onRetry={() => void found.refetch()} />
        : !found.data ? <p role="status" className="text-sm text-muted-foreground">Following the transfers...</p>
          : ways.length === 0 ? <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">No onward transfer to a known account{least > 0 ? ` of ${rupees(least)} or more` : ''} in the records.</p>
            : (
              <>
                <p className="text-sm">
                  {found.data.truncated ? `There are more ways than were looked at. These are the ${count(ways.length)} shortest. Take fewer steps or a higher amount to see fewer.` : `${some(ways.length, 'way')} found.`}
                </p>
                <ul className="space-y-2">
                  {ways.slice(0, shown).map((way) => (
                    <li key={way.hops.map((hop) => hop.transactionId).join()} className="rounded-lg border bg-card p-3">
                      <ol className="space-y-1.5 text-sm">
                        {way.hops.map((hop) => (
                          <li key={hop.transactionId} className="flex flex-wrap items-baseline gap-x-2">
                            <span className="font-mono text-[13px]">{nameOf(hop.fromAccountId)}</span>
                            <ArrowRight aria-label="to" className="size-3.5 self-center text-muted-foreground" />
                            <span className="font-mono text-[13px]">{nameOf(hop.toAccountId)}</span>
                            <span className="font-medium tabular-nums">{rupees(hop.amount)}</span>
                            <span className="text-muted-foreground">{istDayOrTime(hop.occurredAt)}</span>
                            <SourceLink source={hop.source} onOpen={onOpenFile} />
                          </li>
                        ))}
                      </ol>
                    </li>
                  ))}
                </ul>
                {ways.length > shown && (
                  <p className="flex items-center gap-3 text-sm text-muted-foreground">
                    <Button variant="outline" size="sm" onClick={() => setShown((n) => n + WAYS_SHOWN)}>Show {count(Math.min(WAYS_SHOWN, ways.length - shown))} more</Button>
                    {some(ways.length - shown, 'way')} below.
                  </p>
                )}
              </>
            )}
    </section>
  );
}
