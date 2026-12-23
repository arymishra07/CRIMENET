'use client';

import { SourceLink } from '@/components/record-source';
import { Answer, Meaning } from '@/components/records/answer';
import { LongTable } from '@/components/records/long-table';
import { count, istTime, some } from '@/lib/ist';
import { useAnalysis, type BetweenRow, type CommonRow, type NumberRow, type PassedOnRow } from '../api/use-cdr';
import { daysOf } from '../lib/choices';
import { CallsButton, NumberButton, type AskProps } from './number-answers';

/** Two numbers side by side: their own contact, who both know, and what was passed on. */
export function TwoNumbers({ numbers, ...props }: AskProps & { numbers: NumberRow[] }) {
  const { number, get, choose } = props;
  const other = get('with');
  return (
    <>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        choose({ with: String(new FormData(event.currentTarget).get('with') ?? '').trim() });
      }}>
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Second number</span>
          <input key={other} name="with" list="other-numbers" defaultValue={other} placeholder="Choose or type a number" autoComplete="off"
            className="h-8 w-60 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
        </label>
        <datalist id="other-numbers">{numbers.filter((row) => row.number !== number).slice(0, 500).map((row) => <option key={row.number} value={row.number} />)}</datalist>
        <button type="submit" className="h-8 rounded-lg border px-3 text-sm font-medium hover:bg-muted">Compare</button>
      </form>
      {!other ? <p className="text-sm text-muted-foreground">Choose a second number to see what the records say about the two.</p>
        : other === number ? <p role="alert" className="text-sm">This is the same number. Choose another one.</p>
          : <Compared key={other} {...props} other={other} />}
    </>
  );
}

function Compared({ caseId, number, other, get, choose, onOpenFile }: AskProps & { other: string }) {
  const between = useAnalysis<BetweenRow>(caseId, 'first-last', { target: number, counterparty: other });
  const common = useAnalysis<CommonRow>(caseId, 'common-numbers', { targets: [number, other], ...daysOf(get) });
  return (
    <div className="space-y-6">
      <section aria-label="Contact between the two" className="space-y-2">
        <h3 className="text-sm font-semibold">Contact between the two</h3>
        <Answer asked={between} empty="These two have no record together in the files of this case.">
          {([row]) => (row && row.callCount > 0 && row.firstCall && row.lastCall ? (
            <div className="space-y-1.5 rounded-lg border bg-card p-3 text-sm">
              <p>{some(row.callCount, 'call or message', 'calls and messages')} between them, over all days. <CallsButton choose={choose} filter={{ of: number, other }} /></p>
              <p>First on {istTime(row.firstCall)}. {row.firstSource && <SourceLink source={row.firstSource} onOpen={onOpenFile} />}</p>
              <p>Last on {istTime(row.lastCall)}. {row.lastSource && <SourceLink source={row.lastSource} onOpen={onOpenFile} />}</p>
            </div>
          ) : <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">These two have no record together in the files of this case.</p>)}
        </Answer>
      </section>

      <section aria-label="Contacts of both" className="space-y-2">
        <h3 className="text-sm font-semibold">Contacts of both</h3>
        <Meaning>Numbers that both were in touch with. A bank, a delivery service or an operator is often among them, so look at who it is before you draw a line.</Meaning>
        <Answer asked={common} empty="They have no contact in common on these days.">
          {(rows) => (
            <LongTable label="Contacts of both" rows={rows} keyOf={(r) => r.number} columns={[
              { head: 'Number', cell: (r) => <NumberButton number={r.number} choose={choose} /> },
              { head: 'Calls', figure: true, cell: (r) => count(r.totalCalls - r.smsCount) },
              { head: 'Messages', figure: true, cell: (r) => count(r.smsCount) },
              { head: 'First', cell: (r) => istTime(r.firstContact) },
              { head: 'Last', cell: (r) => istTime(r.lastContact) },
              { head: 'With the first', cell: (r) => <CallsButton choose={choose} filter={{ of: number, other: r.number }} /> },
              { head: 'With the second', cell: (r) => <CallsButton choose={choose} filter={{ of: other, other: r.number }} /> },
            ]} />
          )}
        </Answer>
      </section>

      <PassedOn caseId={caseId} from={number} to={other} choose={choose} onOpenFile={onOpenFile} />
      <PassedOn caseId={caseId} from={other} to={number} choose={choose} onOpenFile={onOpenFile} />
    </div>
  );
}

function PassedOn({ caseId, from, to, choose, onOpenFile }: Pick<AskProps, 'caseId' | 'choose' | 'onOpenFile'> & { from: string; to: string }) {
  const asked = useAnalysis<PassedOnRow>(caseId, 'follow-up-calls', { a: from, b: to, windowMinutes: 60 });
  const title = `After ${from} called ${to}`;
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <Meaning>Whom {to} called within 60 minutes of being called by {from}, over all days. One call after another is a reason to ask, not proof that a message was passed on.</Meaning>
      <Answer asked={asked} empty={`${to} called nobody else within 60 minutes of a call from ${from}.`}>
        {(rows) => (
          <LongTable label={title} rows={rows} keyOf={(r, index) => `${r.abCallAt}-${r.bcCallAt}-${index}`} columns={[
            { head: 'Was called at', cell: (r) => <div className="min-w-36">{istTime(r.abCallAt)}<br /><SourceLink source={r.abSource} onOpen={onOpenFile} /></div> },
            { head: 'Then called', cell: (r) => <NumberButton number={r.c} choose={choose} /> },
            { head: 'At', cell: (r) => <div className="min-w-36">{istTime(r.bcCallAt)}<br /><SourceLink source={r.bcSource} onOpen={onOpenFile} /></div> },
            { head: 'Minutes later', figure: true, cell: (r) => (r.gapMinutes < 1 ? 'Under 1' : count(Math.round(r.gapMinutes))) },
          ]} />
        )}
      </Answer>
    </section>
  );
}
