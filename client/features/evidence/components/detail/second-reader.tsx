'use client';

import { Button } from '@/components/ui/button';
import { formatIST } from '@/features/cases/lib/format';
import { useCan } from '@/lib/hooks/use-can';
import { useAskSecondReader, useSecondReader, type Asked, type BillView, type Place, type ReportPlace } from '../../api/second-reader';
import { FIELD_NAMES } from '../../api/text-check';
import { Section } from './section';
import { PageButton } from './text-check';

const SAME_AS = {
  both: 'the same as the text and the page', file: "the same as the file's text", picture: 'the same as the page', neither: 'unlike both',
} as const;
const MISSING = { unreadable: 'It could not read this place either.', not_there: 'It says that nothing is written in this field.' } as const;
const BILL_NAMES: Record<string, string> = { total: 'Total', invoiceId: 'Invoice number', revision: 'Revision', invoiceDate: 'Invoice date', issuer: 'Issued by' };
const OPEN = { NOT_FOUND: 'Not found', UNREADABLE: 'Not readable', CONFLICTING: 'Given in two ways' } as const;
const AGREEMENT = { SAME: 'Same as our reading', DIFFERS: 'Differs from our reading', ONLY_SECOND_READER: 'Read by the second reader only' } as const;

interface Asking { mayAsk: boolean; busy: boolean; ask: (place: Place) => void }

/** What came of asking about one place, and the button. An error is never shown as an empty answer. */
function AskPlace({ asked, name, place, asking }: { asked: Asked | null; name: string; place: Place; asking: Asking }) {
  return (
    <div className="space-y-1">
      {asked?.state === 'ERROR' && <p role="alert" className="text-destructive">{asked.why}</p>}
      {asked?.state === 'RUNNING' && <p role="status">This place is being read. Open the file again in a minute.</p>}
      {asked?.instructionInDocument && <p>The paper holds words that are meant for software. They were not followed.</p>}
      {asked?.state === 'DONE' && <p className="text-xs text-muted-foreground">Read by {asked.model ?? 'an unknown model'}, {formatIST(asked.at)}</p>}
      {asking.mayAsk && asked?.state !== 'DONE' && asked?.state !== 'RUNNING' && (
        <Button size="sm" variant="outline" disabled={asking.busy} aria-label={`Ask the second reader about ${name}`} onClick={() => asking.ask(place)}>
          {asked ? 'Ask again' : 'Ask the second reader'}
        </Button>
      )}
    </div>
  );
}

function ReportPlaces({ places, asking, onOpenPage }: { places: ReportPlace[]; asking: Asking; onOpenPage?: (page: number) => void }) {
  return (
    <ul className="space-y-3">
      {places.map((place) => {
        const { field, page, file, picture, third, asked } = place;
        const name = FIELD_NAMES[field] ?? field;
        return (
          <li key={`${field}:${page}`} className="space-y-1">
            <p className="font-medium">{name}<PageButton page={page} onOpenPage={onOpenPage} /></p>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4">
              <dt className="text-muted-foreground">Text of the file</dt><dd>{file ?? 'Nothing read'}</dd>
              <dt className="text-muted-foreground">Picture of the page</dt><dd>{picture ?? 'Nothing read'}</dd>
              {third && (
                <>
                  <dt className="text-muted-foreground">Second reader</dt>
                  <dd>{third.text ?? (third.missing && MISSING[third.missing])}{third.sameAs && <span className="block text-xs text-muted-foreground">This is {SAME_AS[third.sameAs]}.</span>}</dd>
                </>
              )}
            </dl>
            <AskPlace asked={asked} name={name} place={{ part: 'fir-fields', page, field }} asking={asking} />
          </li>
        );
      })}
    </ul>
  );
}

function BillPlaces({ bill, asking, onOpenPage }: { bill: BillView; asking: Asking; onOpenPage?: (page: number) => void }) {
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead className="text-muted-foreground"><tr><th className="pr-4 font-normal">Field</th><th className="pr-4 font-normal">Our reading</th><th className="font-normal">Second reader</th></tr></thead>
          <tbody>
            {bill.fields.map(({ field, ours, open, second }) => (
              <tr key={field} className="border-t align-top">
                <th scope="row" className="py-1 pr-4 font-normal">{BILL_NAMES[field] ?? field}</th>
                <td className="py-1 pr-4">{ours ?? (open && OPEN[open])}</td>
                <td className="py-1">
                  {second.map(({ page, quote, value, unit, agreement }) => (
                    <p key={`${page}:${quote}`}>
                      &quot;{quote}&quot;<PageButton page={page} onOpenPage={onOpenPage} />
                      <span className="block text-xs text-muted-foreground">
                        {value === null ? 'Our code cannot read a value in this.' : value !== quote && `Read by our code as ${value}${unit ? ` ${unit}` : ''}.`} {AGREEMENT[agreement]}.
                      </span>
                    </p>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2">
        {bill.pages.map(({ page, asked }) => (
          <li key={page} className="space-y-1">
            <p className="font-medium">Page {page}</p>
            {Boolean(asked?.dropped) && <p>{asked!.dropped} of its quotes do not stand where it said. They were thrown away.</p>}
            <AskPlace asked={asked} name={`page ${page}`} place={{ part: 'bill-fields', page }} asking={asking} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The optional second reader. Switched off, or with nothing to ask, it is not shown at all. */
export function SecondReader({ fileId, onOpenPage }: { fileId: string; onOpenPage?: (page: number) => void }) {
  const view = useSecondReader(fileId);
  const asked = useAskSecondReader(fileId);
  const mayChange = useCan('case', 'update');
  if (view.isPending) return null;
  if (view.isError) return <Section title="Second reader"><p role="alert" className="text-sm text-destructive">{view.error.message}</p></Section>;
  const { parts, report, bill } = view.data;
  if (report.length === 0 && !bill) return null;

  const refusal = parts.find(({ part }) => part === (bill ? 'bill-fields' : 'fir-fields'))?.refusal ?? null;
  const asking = { mayAsk: mayChange && !refusal, busy: asked.isPending, ask: asked.mutate };
  const kept = [...report, ...(bill?.pages ?? [])].some((place) => place.asked?.why === asked.error?.message);
  return (
    <Section title="Second reader">
      <div className="space-y-3 text-sm">
        <p>
          A language model outside the network can be asked about one place at a time. It says what is written there and nothing about whether it is true.
          It is no further source, and no result uses its answer. Look at the page yourself.
        </p>
        {refusal ? <p className="rounded-md border p-3">Nothing is sent: {refusal}</p> : (
          <p className="text-xs text-muted-foreground">
            {bill ? 'Asking sends the text of that page. Names, numbers and addresses that are recognised are taken out first; some can be missed.'
              : 'Asking sends a picture of that one field. A name in a picture cannot be hidden.'}
          </p>
        )}
        {asked.isPending && <p role="status">The second reader is being asked...</p>}
        {asked.isError && !kept && <p role="alert" className="text-destructive">{asked.error.message}</p>}
        {report.length > 0 && <ReportPlaces places={report} asking={asking} onOpenPage={onOpenPage} />}
        {bill && <BillPlaces bill={bill} asking={asking} onOpenPage={onOpenPage} />}
      </div>
    </Section>
  );
}
