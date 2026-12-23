/**
 * Reads the few fields an amount comparison needs from the words of a PDF: by the labels printed beside or above
 * them, by the columns of a table, or from the sentences of a letter. A field that is absent, doubtful or given in
 * two ways is unknown; nothing is assumed.
 */
import type { WordPlace } from '../evidence/source-place.js';
import type { SourcePlace } from '../provenance/source-locator.js';
import { dayIn, plain } from './day.js';
import { inReadingOrder } from './hindi-order.js';
import { readLetter } from './letter-reader.js';
import { decimalText, parseMoney, type Currency } from './money.js';
import { cellBelow, cellOf, linesOf, type Cell, type Line } from './page-layout.js';
import { compile, DATE_LABEL, FIELDS, ISSUE_DATE, isLabel, kindOf, labelIn, looksLikeLabel, namesOtherPaper, titlesOf, type Label } from './paper-labels.js';
import { isBuyerWord, letterheadOf, nameIn, partiesOf, sameName, sellerOf, signersOf } from './paper-parties.js';
import { isTableHead, sumsOf, taxScopeIn, totalsOf } from './paper-sums.js';

export { sameName };

export interface PageWords {
  page: number; width: number; height: number; rotation: number; words: WordPlace[];
  /** Its words were read from a picture, or its text and its picture do not say the same. */
  uncertain?: true;
}
export interface StoredPages { pageCount: number | null; pages: PageWords[] }

export type DocumentKind = 'INVOICE' | 'SUPPLIER_CONFIRMATION' | 'PAYMENT';
export type TaxScope = 'INCLUSIVE' | 'EXCLUSIVE';
export type Rounding = 'EXACT' | 'WHOLE_RUPEE';
export type Field = 'kind' | 'issuer' | 'issuerTaxId' | 'invoiceId' | 'revision' | 'invoiceDate' | 'currency' | 'taxScope' | 'rounding' | 'total';
/** How each field is named among the stored observations. A total is named after the paper it stands on. */
export const OBSERVED: Record<Exclude<Field, 'total'>, string> = {
  kind: 'document_kind', issuer: 'issuer', issuerTaxId: 'issuer_tax_number', invoiceId: 'invoice_number', revision: 'invoice_revision',
  invoiceDate: 'invoice_date', currency: 'currency', taxScope: 'tax_scope', rounding: 'rounding_rule',
};
export type Unknown = 'NOT_FOUND' | 'UNREADABLE' | 'CONFLICTING';

export interface SeenValue {
  field: Field;
  /** As it stands in the file. */
  raw: string;
  /** Null: written, but not readable for certain. */
  value: string | null;
  unit?: Currency;
  language?: 'hi';
  place: SourcePlace;
}

export interface DocumentReading {
  kind: DocumentKind | null;
  issuer: string | null;
  issuerTaxId: string | null;
  invoiceId: string | null;
  revision: string | null;
  /** Year-month-day. */
  invoiceDate: string | null;
  /** In minor units. */
  total: bigint | null;
  currency: Currency | null;
  taxScope: TaxScope | null;
  rounding: Rounding | null;
  /** Set when this total is written in lakh or crore and may be rounded: what one more in its last place adds. */
  coarse?: { total: bigint; step: bigint };
  unknown: Partial<Record<Field, Unknown>>;
  /** `missing` are pages the paper itself counts and the file does not hold. */
  pages: { count: number | null; withoutText: number[]; uncertain: number[]; missing: number[] };
  seen: SeenValue[];
}

const AMOUNT = /^[-−(₹$€£\d०-९]|^(?:Rs|INR|USD|EUR|GBP|AED|रु)/i;
const PAID = { field: 'total' as const, pattern: compile(String.raw`(?:amount|payment)(?:\s+(?:paid|amount|received))?|भुगतान\s+राशि|राशि`, '[:=]'), bare: AMOUNT };
type Read = Label | typeof PAID;

function roundingIn(text: string): Rounding | null {
  if (/^(?:none|exact|no rounding|(?:to )?(?:the )?nearest pais[ae])$/i.test(text)) return 'EXACT';
  return /\b(?:whole|nearest|full)\s+rupee\b/i.test(text) ? 'WHOLE_RUPEE' : null;
}

const REVISION = /^0*(\d{1,4})$/;
/** "R17", or "R17 (Revision 2)" and "R17, rev. 2" with both. */
const REFERENCE = /^(?<id>[^\s,;()]*\d[^\s,;()]*)(?:[,;]?\s+\(?(?:revision|rev|संशोधन)\.?\s*(?:no\.?)?\s*:?\s*(?<revision>[\d०-९]+)\)?)?$/iu;

const NUMBER_AND_DATE = /^(?<id>\S*\d\S*?)[,;]?\s+(?:[&/|-]\s*)?(?<named>dt\.?|dated|date|of|दिनांक)?\s*:?\s*(?<date>\S.*)$/iu;

type Parsed = Array<{ field: Field; value: string | null; unit?: Currency; raw?: string }>;

export function parseField(field: Exclude<Read['field'], 'other'> | 'roundOff', raw: string): Parsed {
  switch (field) {
    case 'kind': return [{ field, value: kindOf(raw) }];
    case 'issuer': return [{ field, value: nameIn(raw) }];
    case 'issuerTaxId': return [{ field, value: /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(raw) ? raw : null }];
    case 'invoiceDate': case 'documentDate': return [{ field: 'invoiceDate', value: dayIn(raw) }];
    case 'numberAndDate': {
      const { id, date } = NUMBER_AND_DATE.exec(raw)?.groups ?? {};
      return id && dayIn(date!) ? [...parseField('invoiceId', id), { field: 'invoiceDate', value: dayIn(date!), raw: date }] : [{ field: 'invoiceId', value: null }, { field: 'invoiceDate', value: null }];
    }
    case 'invoiceId': case 'documentId': {
      if (NUMBER_AND_DATE.exec(raw)?.groups!.named && parseField('numberAndDate', raw).every(({ value }) => value)) return parseField('numberAndDate', raw);
      const { id, revision } = REFERENCE.exec(raw.replace(/^#\s?/, ''))?.groups ?? {};
      return [
        { field: 'invoiceId', value: id ? plain(id).toUpperCase() : null, raw: id },
        ...(revision ? [{ field: 'revision' as const, value: plain(revision).replace(REVISION, '$1'), raw: revision }] : []),
      ];
    }
    case 'revision': case 'version': return [{ field: 'revision', value: REVISION.exec(plain(raw))?.[1] ?? null }];
    case 'currency': {
      const read = parseMoney(`${raw} 0`);
      return [{ field, value: read.ok ? read.currency : null }];
    }
    case 'taxScope': return [{ field, value: taxScopeIn(`tax ${raw}`) }];
    case 'rounding': return [{ field, value: roundingIn(raw) }];
    case 'roundOff': {
      const read = parseMoney(raw);
      if (read.ok && read.minor === 0n) return []; // nothing was rounded here, which can be by rule or by chance
      return [{ field: 'rounding', value: read.ok && read.minor > -100n && read.minor < 100n ? 'WHOLE_RUPEE' : null }];
    }
    case 'total': {
      const read = parseMoney(raw);
      // A total marked as a credit or debit is something else than a total to pay.
      return [{ field, value: read.ok && !read.entry ? decimalText(read.minor) : null, unit: (read.ok && read.currency) || undefined }];
    }
  }
}

/** A value of one field as somebody typed it. Null: it cannot be read for certain. */
export function readTyped(field: Exclude<Field, 'kind'>, text: string): { value: string; unit?: Currency } | null {
  const [read] = parseField(field, text.normalize('NFC').replace(/\s+/g, ' ').trim());
  return read?.field === field && read.value !== null ? { value: read.value, unit: read.unit } : null;
}

/** The words that `raw` stands on, or all of them when it cannot be told apart. */
function placeOf(cells: Cell[], raw: string): SourcePlace {
  const { page } = cells[0]!;
  const words = cells.flatMap((cell) => cell.words);
  const wanted = raw.split(' ').length;
  const at = words.findLastIndex((_, i) => cellOf(page, words.slice(i, i + wanted)).text.includes(raw));
  const found = at < 0 ? words : words.slice(at, at + wanted);
  return {
    kind: 'page', page: page.page,
    rect: [Math.min(...found.map((w) => w.x0)), Math.min(...found.map((w) => w.top)), Math.max(...found.map((w) => w.x1)), Math.max(...found.map((w) => w.bottom))],
    pageWidth: page.width, pageHeight: page.height, rotation: page.rotation, units: 'pt', origin: 'top-left',
  };
}

type Seen = SeenValue;
const seenAs = (field: Field, raw: string, value: string | null, cells: Cell[], unit?: Currency): Seen =>
  ({ field, raw, value, ...(unit && { unit }), ...(/[\u0900-\u097f]/.test(raw) && { language: 'hi' as const }), place: placeOf(cells, raw) });

/** What stands under its label when nothing stands beside it. */
const BELOW = new Set<Read['field']>(['invoiceId', 'numberAndDate', 'invoiceDate', 'documentId', 'documentDate', 'revision', 'version', 'issuerTaxId']);
const parses = (label: Read, raw: string) => label.field !== 'other' && parseField(label.field, raw).every(({ value }) => value !== null);

/** A row of a form without colons: a label and its value, in the same two columns as at least two other rows. */
function isFormRow(lines: Line[], at: number): boolean {
  const [name, value, ...more] = lines[at]!;
  if (!name || !value || more.length > 0) return false;
  return lines.slice(Math.max(0, at - 50), at + 50).filter((line) => line !== lines[at] && line.length === 2 && line[0]!.page === name.page && Math.abs(line[0]!.x0 - name.x0) < 3 && Math.abs(line[1]!.x0 - value.x0) < 3
    && labelIn(line[0]!.text)?.pattern.exec(line[0]!.text)?.groups!.value === '' && !looksLikeLabel(line[1]!.text)).length > 1;
}

function belowLabel(lines: Line[], at: number, label: Read, heading: Cell): Cell | null {
  // Headings of a table have a list below them, not the values of this paper.
  if (!BELOW.has(label.field) || isTableHead(lines[at]!) || lines[at]!.some(({ text }) => /^(?:amount|amt|value|total|balance|debit|credit|particulars|description)\b[^:]*$/i.test(text))) return null;
  const found = cellBelow(lines, at, heading);
  if (!found || looksLikeLabel(found.cell.text) || !parses(label, found.cell.text)) return null;
  const next = cellBelow([lines[at]!, ...lines.slice(found.at + 1)], 0, heading)?.cell;
  return next && !labelIn(next.text) && parses(label, next.text) ? null : found.cell;
}

/** `cells` are the words the value stands on. */
interface FromLabel { label: Read; at: number; cell: Cell; cells: Cell[]; seen: Seen[] }

function readCell(lines: Line[], at: number, index: number, labels: Read[]): FromLabel | null {
  const line = lines[at]!;
  const cell = line[index]!;
  for (const label of labels) {
    const { field, pattern, bare } = label;
    const match = pattern.exec(cell.text);
    if (!match || field === 'other') continue;
    const { note = '', colon, value: beside = '' } = match.groups!;
    if (isBuyerWord(note)) return null;
    let cells = [cell];
    let raw = beside.trim();
    let isCertain = true;
    if (!raw) {
      // The value is in the next cells, up to the next label.
      const rest = line.slice(index + 1);
      const end = rest.findIndex(({ text }) => labels.some((other) => isLabel(text, other as Label)) || looksLikeLabel(text));
      cells = end < 0 ? rest : rest.slice(0, end);
      if (cells.length > 1 && field === 'issuer') isCertain = false;
      else if (cells.length > 1 && parses(label, cells[0]!.text) && !cells.slice(1).some(({ text }) => parses(label, text))) cells = cells.slice(0, 1);
      raw = cells.map(({ text }) => text).join(' ');
    }
    if (!raw || (!colon && !bare?.test(raw) && !(cells[0] !== cell && !bare && isFormRow(lines, at)))) {
      const below = beside.trim() ? null : belowLabel(lines, at, label, cell);
      if (!below) continue;
      [raw, cells] = [below.text, [below]];
    }
    const seen = parseField(field, raw).map(({ field: own, raw: part = raw, value, unit }) => seenAs(own, part, isCertain ? value : null, cells, unit));
    return { label, at, cell, cells, seen };
  }
  return null;
}

/** "Invoice No: R17 Date: 3/8/2026" in one run is two labels with their values. */
function apart(line: Line): Line {
  return line.flatMap((cell): Line => {
    const first = labelIn(cell.text);
    const value = first?.pattern.exec(cell.text)?.groups!.value;
    if (!first || !value) return [cell];
    for (let i = 2; i < cell.words.length; i++) {
      const [head, rest] = [cellOf(cell.page, cell.words.slice(0, i)), cellOf(cell.page, cell.words.slice(i))];
      const next = labelIn(rest.text);
      if (!next?.pattern.exec(rest.text)?.groups!.colon) continue;
      const own = first.pattern.exec(head.text)?.groups!.value;
      return own && (first.field === 'other' ? /\d/.test(own) : parses(first, own)) ? [head, ...apart([rest])] : [cell];
    }
    return [cell];
  });
}

/** A date that belongs to the order, the challan or another paper whose number stands beside or above it. */
function isOfOtherPaper(lines: Line[], { at, cell }: FromLabel): boolean {
  const left = lines[at]!.slice(0, lines[at]!.indexOf(cell)).findLast(({ text }) => labelIn(text) || namesOtherPaper(text));
  if (left) return namesOtherPaper(left.text);
  const above = lines[at - 1]?.filter((one) => one.page === cell.page && Math.abs(one.x0 - cell.x0) < 3 && cell.top - one.bottom < 2.5 * (cell.bottom - cell.top)) ?? [];
  return above.some(({ text }) => namesOtherPaper(text));
}

function missingPages(lines: Line[]): number[] {
  const printed = lines.flatMap((line) => {
    const match = /(?:page|पृष्ठ)\s*:?\s*(\d{1,4})\s*(?:of|\/|का)\s*(\d{1,4})(?!\d)/iu.exec(plain(line.map((cell) => cell.text).join(' ')));
    return match ? [[Number(match[1]), Number(match[2])] as const] : [];
  });
  const have = new Set(printed.map(([number]) => number));
  const last = Math.max(0, ...printed.map(([, total]) => total));
  return Array.from({ length: last }, (_, i) => i + 1).filter((number) => !have.has(number));
}

/** "#R17" beside the title. */
const REFERENCE_MARK = /^#\s?(?<id>\S*\d\S*)$/i;

export function readDocument({ pageCount, pages }: StoredPages): DocumentReading {
  const { pages: ordered, isUnclear } = inReadingOrder([...pages].sort((a, b) => a.page - b.page));
  const lines = ordered.flatMap(linesOf).map(apart);
  const read = (labels: Read[]) => lines.flatMap((line, at) => line.flatMap((_, index) => readCell(lines, at, index, labels) ?? []));

  const titles = titlesOf(lines);
  const parties = partiesOf(lines, titles.some(({ text }) => kindOf(text) === 'SUPPLIER_CONFIRMATION'));
  const ofBuyer = new Set(parties.filter(({ side }) => side === 'buyer').flatMap(({ heading, cells }) => [heading, ...cells]));
  const named = new Set(parties.flatMap(({ side, name, heading }) => (side === 'buyer' && name ? [heading] : [])));
  const isBesideBuyer = ({ at, cell }: FromLabel) => lines[at]!.slice(0, lines[at]!.indexOf(cell)).some((left) => named.has(left) || isBuyerWord(left.text) || /^m\/s\b/i.test(left.text));
  // What a buyer is called or numbered is never the issuer's.
  let labelled = read(FIELDS).filter((one) => !(one.label.field === 'issuer' && ofBuyer.has(one.cell))
    && !(one.label.field === 'issuerTaxId' && !/supplier|seller|vendor/i.test(one.cell.text) && (ofBuyer.has(one.cell) || isBesideBuyer(one))));
  const has = (field: Label['field']) => labelled.some(({ label }) => label.field === field);
  // "Document no." can also be the number of the form itself. Beside the date or the type of the document it is the invoice.
  const isOwnNumber = has('documentId') && !(has('documentDate') || labelled.some(({ label, cell }) => label.field === 'kind' && /type/i.test(cell.text)));
  if (isOwnNumber) labelled = labelled.filter(({ label }) => label.field !== 'documentId' && label.field !== 'version');

  let seen: Seen[] = [...titles.map((cell) => seenAs('kind', cell.text, kindOf(cell.text), [cell])), ...labelled.flatMap((one) => one.seen)];
  for (const title of titles) {
    for (const cell of lines.find((line) => line.includes(title))!) {
      const { id } = REFERENCE_MARK.exec(cell.text)?.groups ?? {};
      if (id) seen.push(seenAs('invoiceId', id, plain(id).toUpperCase(), [cell]));
    }
  }

  const kinds = () => new Set(seen.filter(({ field }) => field === 'kind').map(({ value }) => value));
  const letter = [...kinds()].every((kind) => kind === 'SUPPLIER_CONFIRMATION') ? readLetter(lines) : null;
  if (letter?.kind) {
    // A line of running text can begin like a label. The sentence it belongs to was read.
    seen = seen.filter(({ field, value }) => value !== null || !letter.values.some((own) => own.field === field));
    if (kinds().size === 0) seen.push(seenAs('kind', letter.kind.raw, letter.kind.value, letter.kind.cells));
    for (const { field, raw, value, cells } of letter.values) seen.push(seenAs(field, raw, value, cells));
  }
  const kind = kinds().size === 1 ? [...kinds()][0] : null;

  // What a plain "Date" is depends on the paper. A date that is called the invoice's own comes first.
  if (kind === 'INVOICE' && !seen.some(({ field }) => field === 'invoiceDate')) {
    seen.push(...read([ISSUE_DATE, DATE_LABEL]).filter((date) => !isOfOtherPaper(lines, date)).flatMap((date) => date.seen));
  }

  if (!seen.some(({ field }) => field === 'issuer') && (kind === 'INVOICE' || (kind === 'SUPPLIER_CONFIRMATION' && (!letter?.kind || letter.isOwn)))) {
    const taken = new Set(labelled.flatMap(({ cell, cells }) => [cell, ...cells]));
    const signers = signersOf(lines, parties);
    const sellers = sellerOf(parties);
    const taxNumber = labelled.find(({ label, seen: [own] }) => label.field === 'issuerTaxId' && own?.value)?.cell ?? null;
    const top = sellers.length > 0 ? null : letterheadOf(lines, parties, taxNumber, signers, taken);
    const named = top ? [top] : sellers;
    // Signed for somebody else than the one it names.
    const others = named.length > 0 ? signers.filter(({ value }) => !named.some((one) => sameName(one.value ?? '') === sameName(value!))) : [];
    for (const { raw, value, cells } of [...named, ...others]) seen.push(seenAs('issuer', raw, value, cells));
  }

  seen = seen.map((value) => (value.field === 'issuer' && value.value && isUnclear(value.value) ? { ...value, value: null } : value));

  /** Totals in lakh or crore, and those written out. */
  const steps = new Map<bigint, bigint | null>();
  const addTotal = (raw: string, amount: ReturnType<typeof parseMoney>, cells: Cell[]) => {
    // A total marked as a credit or debit is something else than a total to pay.
    const isSum = amount.ok && !amount.entry;
    seen.push(seenAs('total', raw, isSum ? decimalText(amount.minor) : null, cells, (amount.ok && amount.currency) || undefined));
    if (isSum) steps.set(amount.minor, amount.step && steps.get(amount.minor) !== null ? amount.step : null);
  };
  if (kind === 'PAYMENT') seen.push(...read([PAID]).flatMap((one) => one.seen));
  else {
    const found = sumsOf(lines);
    const { totals, tax } = totalsOf(letter?.kind ? { ...found, sums: found.sums.filter(({ amount }) => amount.ok) } : found);
    const said = letter?.kind ? letter.totals : [];
    const isInclusive = said.some(({ scope }) => scope === 'INCLUSIVE');
    for (const { raw, amount, cells, scope, scopeText } of said.filter((one) => !(isInclusive && one.scope === 'EXCLUSIVE'))) {
      addTotal(raw, amount, cells);
      if (scope && scopeText) seen.push(seenAs('taxScope', scopeText.raw, scope, scopeText.cells));
    }
    for (const { raw, amount, cells, scope, note, noteAt } of totals) {
      addTotal(raw, amount, cells);
      const noted = note && parseMoney(`${note} 0`);
      if (scope) seen.push(seenAs('taxScope', note, scope, noteAt));
      if (noted && noted.ok && noted.currency) seen.push(seenAs('currency', note, noted.currency, noteAt));
    }
    if (tax && !totals.some(({ scope }) => scope)) seen.push(seenAs('taxScope', tax.label.text, 'INCLUSIVE', [tax.label]));
    for (const { raw, cells } of found.sums.filter(({ role }) => role === 'roundOff')) {
      seen.push(...parseField('roundOff', raw).map(({ value }) => seenAs('rounding', raw, value, cells)));
    }
    // A total that names no currency is in that of the paper, when the paper has only one.
    const others = [...found.currencies, ...found.sums.flatMap(({ amount, raw, cells }) => (amount.ok && amount.currency ? [{ currency: amount.currency, raw, cells }] : []))];
    if (totals.length > 0 && !seen.some(({ field, unit }) => field === 'currency' || (field === 'total' && unit)) && new Set(others.map(({ currency }) => currency)).size === 1) {
      seen.push(seenAs('currency', others[0]!.raw, others[0]!.currency, others[0]!.cells));
    }
  }
  for (const { unit, raw, place } of seen.filter((value) => value.field === 'total' && value.unit)) seen.push({ field: 'currency', raw, value: unit!, place });

  const unknown: DocumentReading['unknown'] = {};
  function settled<T extends string>(field: Field): T | null {
    const values = seen.filter((value) => value.field === field);
    const distinct = new Set(values.map(({ value }) => (field === 'issuer' && value ? sameName(value) : value)));
    if (values.length === 0) unknown[field] = 'NOT_FOUND';
    else if (distinct.has(null)) unknown[field] = 'UNREADABLE';
    else if (distinct.size > 1) unknown[field] = 'CONFLICTING';
    else return values[0]!.value as T;
    return null;
  }

  const total = settled('total');
  const minor = total === null ? null : BigInt(total.replace('.', ''));
  const step = minor === null ? null : steps.get(minor);
  const withText = new Set(ordered.filter((page) => page.words.length > 0).map((page) => page.page));
  return {
    kind: settled('kind'), issuer: settled('issuer'), issuerTaxId: settled('issuerTaxId'), invoiceId: settled('invoiceId'),
    revision: settled('revision'), invoiceDate: settled('invoiceDate'), currency: settled('currency'), taxScope: settled('taxScope'),
    rounding: settled('rounding'), total: minor, ...(minor !== null && step && { coarse: { total: minor, step } }),
    unknown,
    pages: {
      count: pageCount,
      withoutText: Array.from({ length: pageCount ?? 0 }, (_, i) => i + 1).filter((number) => !withText.has(number)),
      uncertain: ordered.filter((page) => page.uncertain).map((page) => page.page),
      missing: missingPages(lines),
    },
    seen,
  };
}
