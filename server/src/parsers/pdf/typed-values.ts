/** Finds the values an officer relies on in a text: dates, times, numbers, sums, sections of law. */

export type ValueKind = 'date' | 'time' | 'phone' | 'account' | 'amount' | 'section' | 'reference';
/** Fields of a form add names and other text, plain numbers whose zeros count, and a date with its time. */
export type FieldKind = ValueKind | 'text' | 'number' | 'moment';

export interface TypedValue { kind: ValueKind; /** As written, with its zeros. */ value: string; label?: string; start: number; end: number }

const ZEROS = [0x0966, 0x0ae6]; // Devanagari and Gujarati

/** Hindi and Gujarati digits as 0 to 9, one letter for one letter. */
export const plainDigits = (text: string): string =>
  text.replace(/[०-९૦-૯]/g, (digit) => String(digit.charCodeAt(0) - ZEROS.find((zero) => digit.charCodeAt(0) - zero >= 0 && digit.charCodeAt(0) - zero < 10)!));

/** A day, month or year may be masked or left open: "XX/02/2025". */
const DATE = String.raw`(?<![\dX*])(?:[0-3]?\d|(?=.?[X*?])[\dX*?]{2})([/.-])(?:[01]?\d|(?=.?[X*?])[\dX*?]{2})\1(?:\d{4}|\d{2}|(?=.{0,3}[X*?])[\dX*?]{4})(?!\d)`;
const TIME = String.raw`(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?![\d:])`;
const SECTION = String.raw`\d{1,3}[A-Z]{0,2}(?:\((?:\d{1,2}|[a-z])\))*`;

/** In order: what an earlier one has taken is not looked at again. A group is the value without its label. */
const PATTERNS: Array<[ValueKind, RegExp]> = [
  ['date', new RegExp(DATE, 'gi')],
  ['time', new RegExp(TIME, 'g')],
  ['reference', /(?<label>\b(?:FIR|GD|DD|Crime|Case|Invoice|Bill|Order|Cheque|UTR|Ref(?:erence)?|Entry)\.?\s*(?:No|Number|ID)\b)\.?[ \t:#]*(?<value>(?=[A-Z/.-]*\d)[A-Z0-9](?:[A-Z0-9/.-]*[A-Z0-9])?)/gi],
  ['amount', /(?:₹|\bRs\.?|\bINR|रु\.?|रुपये)[ \t]*(?<value>[-−]?\d[\d,]*(?:\.\d{1,2})?)/gi],
  ['amount', /(?<![\d.])(?<value>[-−]?\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?)(?!\d)/g],
  ['phone', /(?<![\dA-Z])(?:\+?91[-\s]?|0)?[6-9]\d{4}[- ]?\d{5}(?!\d)/gi],
  ['account', /(?<![\dA-Z.,])(?:\d{9,18}|[X*]{2,}\d{3,6})(?!\d)/gi],
  ['amount', /(?<![\d./:-])(?<value>[-−]?\d+\.\d{2})(?![\d.])/g],
  ['amount', /(?<![\d./:-])(?<value>\d+)[ \t]*\/-/g],
  ['section', new RegExp(String.raw`(?:\bu\/s|\bsections?|\bsec\.|धाराओं|धारा)[ \t.:]*(?<value>${SECTION}(?:[ \t]*[,/&][ \t]*${SECTION})*)`, 'gi')],
  ['section', new RegExp(String.raw`(?<![\d,.(])${SECTION.replace(/\*$/, '+')}`, 'gi')],
];

export function typedValues(text: string): TypedValue[] {
  let rest = plainDigits(text);
  const found: TypedValue[] = [];
  for (const [kind, pattern] of PATTERNS) {
    rest = rest.replace(pattern, (whole, ...more) => {
      const groups = typeof more.at(-1) === 'object' ? (more.at(-1) as { value?: string; label?: string }) : {};
      const index = more.find((part) => typeof part === 'number') as number;
      const start = index + (groups.value ? whole.lastIndexOf(groups.value) : 0);
      const end = start + (groups.value ?? whole).length;
      found.push({ kind, value: text.slice(start, end), start, end, ...(groups.label && { label: groups.label }) });
      return '\u0001'.repeat(whole.length);
    });
  }
  return found.sort((a, b) => a.start - b.start);
}

/** The date and time written in a text, as one. */
export function momentIn(text: string): { value: string; spans: Array<[number, number]> } | null {
  const found = typedValues(text);
  const date = found.find((v) => v.kind === 'date');
  if (!date) return null;
  const time = found.find((v) => v.kind === 'time');
  return {
    value: time ? `${date.value} ${time.value}` : date.value,
    spans: [[date.start, date.end], ...(time ? [[time.start, time.end] as [number, number]] : [])],
  };
}

/** Values that differ only in how they are set, such as commas in a sum, are the same. Zeros in front are not. */
export function canonical(kind: FieldKind, value: string): string {
  const text = plainDigits(value.normalize('NFC')).replace(/[\u200b-\u200d\ufeff]/g, '');
  switch (kind) {
    case 'amount': return text.replace('−', '-').replace(/[^\d.-]/g, '').replace(/\.0{1,2}$/, '');
    case 'phone': return text.replace(/\D/g, '').replace(/^(?:91|0)(?=\d{10}$)/, '');
    case 'account': return text.replace(/[\s-]/g, '').toUpperCase();
    case 'date': return text.replace(/[.-]/g, '/').toUpperCase();
    case 'moment': {
      const moment = momentIn(text);
      return moment ? moment.value.replace(/[.-]/g, '/').toUpperCase() : '';
    }
    case 'time': return text;
    case 'number': return text.replace(/\s/g, '');
    case 'section':
    case 'reference': return text.replace(/\s/g, '').toUpperCase();
    case 'text': return text.toLowerCase().replace(/[\p{P}\p{S}\s]/gu, '');
  }
}

/** Whether `text`, read at the same place, says `value`. A longer number around it is not the same. */
export function says(text: string, kind: FieldKind, value: string): boolean {
  const wanted = canonical(kind, value);
  if (!wanted) return false;
  if (canonical(kind, text) === wanted) return true;
  if (kind === 'text' || kind === 'moment') return false;
  if (kind !== 'number' && typedValues(text).some((found) => found.kind === kind && canonical(kind, found.value) === wanted)) return true;
  // The label may have run into the number: "No.0042".
  const at = plainDigits(text).match(/[\dX*][\dX*,./()A-Z-]*/gi) ?? [];
  return at.some((part) => canonical(kind, part.replace(/[.,/-]+$/, '')) === wanted);
}
