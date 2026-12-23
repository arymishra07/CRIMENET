'use client';

import Link from 'next/link';
import { useCan } from '@/lib/hooks/use-can';
import { FIELD_NAMES, readingNote, type CheckedValue, type FirDraft, type TextCheck } from '../../api/text-check';

const KINDS: Record<string, string> = {
  date: 'Date', time: 'Time', phone: 'Phone number', account: 'Account number', amount: 'Amount', section: 'Section', reference: 'Reference',
};

const REASONS = {
  time: 'Not compared, because time ran out',
  failed: 'Not compared, because the page could not be read as a picture',
  no_reader: 'Not compared, because the picture reader is not working',
  no_text: 'No text in the file, so only the picture was read',
  unreadable: 'Could not be read: no text could be made out in the picture. It is too dark, blurred or noisy, it is not certain which way up it is, or it holds no text',
  not_read: 'Could not be read at all, so nothing is known of what is there',
} as const;

/** "1 to 3, 5" */
function pageList(pages: number[]): string {
  const runs: [number, number][] = [];
  for (const page of pages) {
    const last = runs.at(-1);
    if (last && last[1] === page - 1) last[1] = page;
    else runs.push([page, page]);
  }
  return runs.map(([from, to]) => (from === to ? `${from}` : `${from} to ${to}`)).join(', ');
}
const pagesText = (pages: number[]) => `${pages.length === 1 ? 'page' : 'pages'} ${pageList(pages)}`;

const nameOf = (value: CheckedValue) => (value.field && FIELD_NAMES[value.field]) ?? value.label ?? KINDS[value.kind] ?? value.kind;

export function PageButton({ page, onOpenPage }: { page: number; onOpenPage?: (page: number) => void }) {
  if (!onOpenPage) return <span className="ml-1 text-xs text-muted-foreground">page {page}</span>;
  return (
    <button type="button" className="ml-1 text-xs text-primary underline" aria-label={`Open page ${page}`} onClick={() => onOpenPage(page)}>
      page {page}
    </button>
  );
}

/** Whether the text inside the file says what its pages show. Neither is called the right one. */
export function TextCheckView({ check, onOpenPage }: { check: TextCheck | null; onOpenPage?: (page: number) => void }) {
  if (!check) {
    return <p className="text-sm text-muted-foreground">Not compared yet. This is done when a file is read.</p>;
  }
  const by = (reason: keyof typeof REASONS | null) => check.pages.filter((page) => page.notCompared === reason).map((page) => page.page);
  const compared = by(null);
  const turned = check.pages.filter((page) => page.turned).map((page) => page.page);
  return (
    <div className="space-y-2 text-sm">
      <p>{compared.length > 0 ? `Compared: ${pagesText(compared)}.` : 'No page was compared.'}</p>
      {(Object.keys(REASONS) as (keyof typeof REASONS)[]).map((reason) => {
        const pages = by(reason);
        return pages.length > 0 && <p key={reason}>{REASONS[reason]}: {pagesText(pages)}.</p>;
      })}
      {turned.length > 0 && <p>Read after turning, because the picture lies on its side or upside down: {pagesText(turned)}.</p>}
      {check.different.length > 0 && (
        <div className="space-y-1 rounded-md border border-attention p-3">
          <p className="font-medium">The file&apos;s text and its pages do not say the same</p>
          <ul className="space-y-1">
            {check.different.map((value, i) => (
              <li key={i}>
                {nameOf(value)}: the text says <strong className="font-medium">{value.file}</strong>, the page shows{' '}
                <strong className="font-medium">{value.picture}</strong>
                <PageButton page={value.page} onOpenPage={onOpenPage} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {check.oneOnly.length > 0 && (
        <details>
          <summary className="cursor-pointer">Read in one of the two only: {check.oneOnly.length}</summary>
          <ul className="mt-1 space-y-1">
            {check.oneOnly.map((value, i) => (
              <li key={i}>
                {nameOf(value)}: {value.file ?? value.picture},{' '}
                {value.unclear
                  ? value.file === null ? 'a guess: on the page only, and not clear there' : `in the text. The page is not clear there and may say ${value.picture}`
                  : value.status === 'file_only' ? 'in the text only' : 'on the page only'}
                <PageButton page={value.page} onOpenPage={onOpenPage} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {check.notListed > 0 && <p>{check.notListed} more are not listed here.</p>}
      {compared.length > 0 && <p>The same in both: {check.same}.</p>}
      <p className="text-xs text-muted-foreground">
        Checked are dates, times, sums, phone and account numbers, references and the fields of a police report. The picture reader makes
        mistakes, so a difference does not show that anybody changed the file. Look at the page.
      </p>
    </div>
  );
}

/** Fields of the police form without a value, and the pages on which they may still stand. */
export function NotFound({ fir: { missing, unread = [] } }: { fir: FirDraft }) {
  return (
    <>
      {missing.length > 0 && <p>Not found in the report: {missing.map((name) => FIELD_NAMES[name] ?? name).join(', ')}.</p>}
      {unread.length > 0 && <p>Could not be read: {pagesText(unread)}. Look there yourself, because something may be missing here.</p>}
    </>
  );
}

/** What the police form says, field by field, and the way to a new case. */
export function FirFields({ fileId, fir, onOpenPage }: { fileId: string; fir: FirDraft; onOpenPage?: (page: number) => void }) {
  const mayRegister = useCan('case', 'create');
  return (
    <div className="space-y-2 text-sm">
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        {fir.fields.map((field) => {
          const note = readingNote(field);
          return (
            <div key={field.name} className="contents">
              <dt className="max-w-40 text-muted-foreground">{FIELD_NAMES[field.name] ?? field.name}</dt>
              <dd>
                {field.value}
                <PageButton page={field.page} onOpenPage={onOpenPage} />
                {note && <span className="block text-xs text-muted-foreground">{note}</span>}
              </dd>
            </div>
          );
        })}
      </dl>
      <NotFound fir={fir} />
      {mayRegister && (
        <Link href={`/cases/new?fir=${encodeURIComponent(fileId)}`} className="inline-block text-primary underline">
          Register a new case from this report
        </Link>
      )}
    </div>
  );
}
