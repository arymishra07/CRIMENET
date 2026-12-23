/**
 * Whether the total of an invoice agrees with the total its supplier confirms. Fixed rules only: a
 * difference counts as a contradiction when both papers speak of the same thing and the reply is
 * known to come from the supplier. Every condition that is not met is a reason, and gives no verdict.
 */
import type { FindingOutcome } from '../generated/prisma/client.js';
import { sameName, type DocumentReading, type Field, type Rounding } from './document-reader.js';
import { formatMoney, roundToWhole, type Currency } from './money.js';

export const INVOICE_TOTAL_RULE = { id: 'FIN-INVOICE-TOTAL', version: '2' };

export const AUTHORITY_STATES = ['AUTHENTICATED', 'NOT_CONFIRMED', 'UNAVAILABLE'] as const;
export type AuthorityState = (typeof AUTHORITY_STATES)[number];
export type Side = 'invoice' | 'source';
export interface Reason { code: string; /** Left out when it is about both. */ document?: Side; /** Of several statements: its place among them. */ file?: number; text: string }

export interface ShownAmount { label: string; minor: string; currency: Currency; text: string; /** After the rounding rule, when that changes it. */ rounded?: string }
export interface Arithmetic {
  amounts: ShownAmount[];
  operation: string;
  /** What the paper itself gives as the result, where that is what is checked. */
  stated?: { minor: string; currency: Currency; text: string };
  difference: { minor: string; currency: Currency; text: string };
}
export interface InvoiceTotalResult {
  outcome: FindingOutcome;
  rounding: Rounding | null;
  reasons: Reason[];
  compared: Array<{ field: string; invoice: string | null; source: string | null; same: boolean | null }>;
  arithmetic: Arithmetic | null;
}

type TextField = Exclude<Field, 'total'>;

const NAME: Record<Side, string> = { invoice: 'The invoice', source: 'The other file' };
const WHY = { NOT_FOUND: 'was not found in it', UNREADABLE: 'is there but cannot be read for certain', CONFLICTING: 'is given in two different ways' };
const FIELDS: Array<[TextField, code: string, name: string]> = [
  ['invoiceId', 'INVOICE_NUMBER', 'invoice number'], ['revision', 'REVISION', 'revision'], ['issuer', 'ISSUER', 'issuer'],
  ['currency', 'CURRENCY', 'currency'], ['taxScope', 'TAX_SCOPE', 'statement whether tax is included'],
];
const AUTHORITY: Record<AuthorityState | 'NONE', Reason | null> = {
  AUTHENTICATED: null,
  NONE: { code: 'AUTHORITY_NOT_RECORDED', text: 'Nobody has recorded whether this reply really comes from the supplier.' },
  NOT_CONFIRMED: { code: 'AUTHORITY_NOT_CONFIRMED', text: 'It was checked whether this reply comes from the supplier, and that was not confirmed.' },
  UNAVAILABLE: { code: 'AUTHORITY_UNAVAILABLE', text: 'It could not be checked whether this reply comes from the supplier.' },
};

const unknown = (paper: DocumentReading, document: Side, field: Field, code: string, name: string): Reason[] =>
  [{ code: `${code}_UNKNOWN`, document, text: `${NAME[document]}: the ${name} ${WHY[paper.unknown[field] ?? 'NOT_FOUND']}.` }];

function pageReasons({ pages }: DocumentReading, document: Side): Reason[] {
  const list = (numbers: number[]) => `${numbers.length === 1 ? 'page' : 'pages'} ${numbers.join(', ')}`;
  if (pages.count === null) return [{ code: 'PAGE_COUNT_UNKNOWN', document, text: `${NAME[document]}: it is not known how many pages it has, so one may be missing.` }];
  return [
    ...(pages.missing.length ? [{ code: 'PAGES_MISSING', document, text: `${NAME[document]} counts more pages than the file holds: ${list(pages.missing)} missing.` }] : []),
    ...(pages.withoutText.length
      ? [{ code: 'PAGES_WITHOUT_TEXT', document, text: `${NAME[document]}: ${list(pages.withoutText)} gave no text. It may be blank or a scan, or nobody could read it, so something on it could be missed.` }]
      : []),
    ...(pages.uncertain.length
      ? [{ code: 'PAGES_NOT_CERTAIN', document, text: `${NAME[document]}: the text of ${list(pages.uncertain)} was read from a picture, was not compared with the picture, or does not say the same as it. A misread digit would look like a difference, so look at the page itself.` }]
      : []),
  ];
}

/** Whether both name the same issuer. A tax number settles it; names are compared when one side has none. */
function sameIssuer(a: DocumentReading, b: DocumentReading): boolean | null {
  if (a.issuerTaxId && b.issuerTaxId) return a.issuerTaxId === b.issuerTaxId;
  return a.issuer && b.issuer ? sameName(a.issuer) === sameName(b.issuer) : null;
}

export function subtract(first: { label: string; minor: bigint }, second: { label: string; minor: bigint }, currency: Currency, rounding: Rounding | null): Arithmetic {
  const money = (minor: bigint) => formatMoney({ minor, currency });
  const used = [first, second].map(({ minor }) => (rounding === 'WHOLE_RUPEE' ? roundToWhole(minor) : minor)) as [bigint, bigint];
  const difference = used[0] - used[1];
  return {
    amounts: [first, second].map(({ label, minor }, i) => ({
      label, minor: String(minor), currency, text: money(minor), ...(used[i] !== minor && { rounded: money(used[i]!) }),
    })),
    operation: `${money(used[0])} - ${money(used[1])} = ${money(difference)}`,
    difference: { minor: String(difference), currency, text: money(difference) },
  };
}

/** A sum in lakh or crore can stand for any sum that comes to it. One that has been replaced since is exact. */
function coarseReasons(papers: ReadonlyArray<readonly [DocumentReading, Side]>, difference: bigint): Reason[] {
  return papers.flatMap(([{ coarse, total }, document]) => (coarse && coarse.total === total && (difference < 0n ? -difference : difference) < coarse.step
    ? [{ code: 'ROUNDING_COARSE', document, text: `${NAME[document]} gives its total in lakh or crore, which may be rounded. The difference is smaller than that.` }]
    : []));
}

const LABEL = { SUPPLIER_CONFIRMATION: 'Total confirmed by the supplier', PAYMENT: 'Amount paid', INVOICE: 'Total of the other invoice' };

export function compareInvoiceTotal(input: {
  invoice: DocumentReading;
  source: DocumentReading;
  /** What is on record about the origin of the source; null: nothing. */
  authority: AuthorityState | null;
  /** Chosen for this comparison. Left out, both papers have to state the same one. */
  rounding?: Rounding;
}): InvoiceTotalResult {
  const { invoice, source } = input;
  const issuer = sameIssuer(invoice, source);
  const equal = (field: TextField) => (field === 'issuer' ? issuer : invoice[field] && source[field] ? invoice[field] === source[field] : null);
  const compared = [...FIELDS.map(([field]) => field), 'invoiceDate' as const].map((field) => ({
    field, invoice: invoice[field], source: source[field], same: equal(field),
  }));
  const rounding = input.rounding ?? (invoice.rounding === source.rounding ? invoice.rounding : null) ?? null;
  const done = (outcome: FindingOutcome, reasons: Reason[], arithmetic: Arithmetic | null = null): InvoiceTotalResult => ({ outcome, rounding, reasons, compared, arithmetic });

  if (invoice.kind && invoice.kind !== 'INVOICE') {
    return done('NOT_APPLICABLE', [{ code: 'NOT_AN_INVOICE', document: 'invoice', text: 'The first file is not an invoice, so it has no invoice total to check.' }]);
  }

  const comparable = invoice.total !== null && source.total !== null && invoice.currency && equal('currency') && equal('invoiceId') && source.kind;
  const arithmetic = comparable
    ? subtract({ label: 'Total of the invoice', minor: invoice.total! }, { label: LABEL[source.kind!], minor: source.total! }, invoice.currency!, rounding)
    : null;

  if (source.kind && source.kind !== 'SUPPLIER_CONFIRMATION') {
    const text = source.kind === 'PAYMENT'
      ? 'A payment shows how much was paid, not how much the invoice asks for. It can be a part payment.'
      : 'The other file is an invoice too. It does not confirm this one.';
    return done('INCONCLUSIVE', [{ code: 'OTHER_MEANING', text }], arithmetic);
  }

  const sides = [[invoice, 'invoice'], [source, 'source']] as const;
  const stated = [invoice.rounding, source.rounding].filter((rule) => rule !== null);
  const reasons: Reason[] = [
    ...sides.flatMap(([paper, side]) => [
      ...(paper.kind ? [] : unknown(paper, side, 'kind', 'KIND', 'kind of paper')),
      ...pageReasons(paper, side),
      ...(paper.total === null ? unknown(paper, side, 'total', 'TOTAL', 'total') : []),
    ]),
    ...FIELDS.flatMap(([field, code, name]) => {
      const same = equal(field);
      if (same === null) return sides.flatMap(([paper, side]) => (paper[field] === null ? unknown(paper, side, field, code, name) : []));
      return same ? [] : [{ code: `${code}_DIFFERENT`, text: `The two files do not have the same ${name}.` }];
    }),
    ...(equal('invoiceDate') === false ? [{ code: 'INVOICE_DATE_DIFFERENT', text: 'The two files give different dates for the invoice.' }] : []),
    ...(stated.some((rule) => rule !== (input.rounding ?? stated[0]))
      ? [{ code: 'ROUNDING_DIFFERENT', text: 'The rounding rules do not agree, so a small difference could come from rounding.' }]
      : rounding ? [] : [{ code: 'ROUNDING_NOT_STATED', text: 'It is not stated how both sums were rounded. Choose the rounding rule for this comparison.' }]),
    ...(arithmetic ? coarseReasons(sides, BigInt(arithmetic.difference.minor)) : []),
  ];
  const authority = AUTHORITY[input.authority ?? 'NONE'];
  if (reasons.length > 0) return done('INCONCLUSIVE', [...reasons, ...(authority ? [authority] : [])], arithmetic);
  if (authority) return done('UNVERIFIED', [authority], arithmetic);
  return done(arithmetic!.difference.minor === '0' ? 'SUPPORTED' : 'CONTRADICTED', [], arithmetic);
}
