/**
 * The sums on a bill: what each one is, by its label or the heading of its column, and which of them is the total.
 * Subtotal, tax, round-off, advance, old balance and amount due are different things. Where the paper does not show
 * which sum is the total, there is none.
 */
import { amountInWords } from './amount-words.js';
import type { TaxScope } from './document-reader.js';
import { parseMoney, type Currency, type ReadAmount } from './money.js';
import { cellBelow, cellOf, headingOver, type Cell, type Line } from './page-layout.js';
import { compile, labelIn } from './paper-labels.js';

type Role = 'total' | 'payable' | 'due' | 'base' | 'tax' | 'allTaxes' | 'roundOff' | 'charge' | 'discount' | 'paid' | 'previous';
export interface Sum {
  role: Role;
  /** As it stands in the file. */
  raw: string;
  cells: Cell[];
  amount: ReadAmount;
  label: Cell;
  /** What is said about tax and currency beside the sum, and where. */
  note: string;
  noteAt: Cell[];
  scope: TaxScope | null;
  at: number;
}

const HINDI_SUM = '(?:राशि|योग|मूल्य|रकम)';
const ROLES: Array<[Role, string]> = [
  ['roundOff', String.raw`(?:less\s*:?\s*|add\s*:?\s*)?round(?:ed|ing)?\s*-?\s*off(?:\s+(?:amount|amt))?|पूर्णांकन|राउंड\s+ऑफ`],
  ['previous', String.raw`(?:previous|old|last|opening|past)\s+(?:balance|dues?|outstanding|arrears)(?:\s+amount)?|arrears|balance\s+(?:b/?f|brought\s+forward)|(?:पिछला|पुराना)\s+(?:बकाया|शेष)`],
  ['paid', String.raw`(?:less\s*:?\s*)?(?:advance|part\s+payment|deposit|(?:amount|payment)\s+(?:paid|received)|paid|received|credit\s+note|tds)(?:\s+(?:paid|received|payment|amount|adjusted|adjustment))*|अग्रिम(?:\s+(?:राशि|भुगतान|जमा))*|जमा(?:\s+राशि)?|प्राप्त(?:\s+राशि)?|भुगतान\s+(?:किया|राशि)`],
  ['discount', String.raw`(?:less\s*:?\s*)?(?:(?:trade|cash|special|total)\s+)?(?:discount|disc|rebate)(?:\s+(?:amount|amt))?|छूट`],
  ['charge', String.raw`(?:add\s*:?\s*)?(?:freight|packing|forwarding|loading|transport(?:ation)?|courier|delivery|shipping|handling|insurance|installation|labou?r|other)(?:\s*(?:&|and)\s*(?:packing|forwarding|handling|insurance))?(?:\s+(?:charges?|cost|amount))?|ढुलाई|भाड़ा|मालभाड़ा|अन्य\s+शुल्क`],
  ['base', String.raw`sub\s*-?\s*total|(?:total\s+)?(?:taxable|tax'?ble|assessable|basic)\s*(?:value|amount|amt)?|(?:value|amount)\s+before\s+(?:tax(?:es)?|gst)|कर\s*-?\s*योग्य\s+${HINDI_SUM}|उप\s*-?\s*${HINDI_SUM}`],
  ['allTaxes', String.raw`total\s+(?:tax(?:es)?|gst)(?:\s+(?:amount|amt))?|कुल\s+(?:कर|जीएसटी)(?:\s+राशि)?`],
  ['tax', String.raw`(?:(?:add|output|input)\s*:?\s*)?(?:[csi]gst(?:\s*/\s*utgst)?|utgst|gst|vat|cess|tcs|(?:(?:central|state|integrated|sales|service)\s+)?tax|(?:सी|एस|आई)?जीएसटी|कर)(?:\s+(?:amount|amt|राशि))?`],
  ['payable', String.raw`(?:total|grand\s+total)\s+(?:amount\s+)?payable|कुल\s+देय(?:\s+${HINDI_SUM})?`],
  ['due', String.raw`(?:(?:total|net)\s+)?(?:amount|balance)(?:\s+(?:amount|now))?\s+(?:due|payable)|(?:net|total)\s+(?:payable|due)(?:\s+amount)?|(?:net|final)\s+(?:amount|amt|total|value)|(?:amount\s+)?to\s+(?:pay|be\s+paid)|you\s+pay|payable(?:\s+amount)?|balance(?:\s+amount)?|outstanding(?:\s+amount)?|(?:देय|शेष|बकाया)(?:\s+${HINDI_SUM})?`],
  ['total', String.raw`g\.?\s*total(?:\s+(?:amount|value))?|(?:total|value|(?:invoice\s+|bill\s+)?amount)\s+as\s+per\s+(?:our\s+|the\s+)?(?:books?|records?|ledger|accounts?)|(?:(?:confirmed|grand|invoice|bill)\s+)*total(?:\s+(?:invoice|inv\.?|bill|sale))?(?:\s+(?:amount|amt|value|sum))?(?:\s+of\s+(?:the\s+)?(?:invoice|bill))?(?:\s+in\s+figures)?|(?:invoice|inv\.?|bill|confirmed)\s+(?:amount|amt|value)|(?:amount|value)\s+(?:of\s+(?:the\s+)?(?:invoice|bill)|confirmed)|(?:कुल|सकल|बीजक|बिल)\s+${HINDI_SUM}|कुल|महायोग`],
];
const PATTERNS = ROLES.map(([role, label]) => ({ role, pattern: compile(String.raw`(?:${label})(?:\.|\s*(?:@|at)?\s*[\d०-९]{1,2}(?:\.[\d०-९]+)?\s*%)?`, '[:=]') }));
/** "Total Rs." with the number in the next cell. */
const MARK = /^(?:in\s+)?(?:₹|\$|€|£|Rs\.?|INR|USD|EUR|GBP|AED|रु\.?|रुपये)$/i;
/** What is said about tax behind the sum. */
const BEHIND = /^(?<sum>.*\d(?:\s*\/-)?(?:\s*\([^)]*\bonly\))?)\s*[,(]*\s*(?<note>(?:incl|excl|with|without|plus|gst|tax|जीएसटी|कर)[^)\d]*(?:\d+\s*%[^)\d]*)?)\)?\.?$/iu;
const AMOUNT = /^[-−(₹$€£\d०-९]|^(?:Rs|INR|USD|EUR|GBP|AED|रु)/i;
const IN_WORDS = /\bin\s+words\b|शब्दों\s+में/i;

/** Which sum a label or heading names, and what stands beside it. */
function roleIn(text: string): { role: Role; note: string; colon: boolean; value: string } | null {
  if (IN_WORDS.test(text)) return null;
  for (const { role, pattern } of PATTERNS) {
    const { note = '', tax = '', colon, value = '' } = pattern.exec(text)?.groups ?? { value: 'x' };
    if (!value || colon || AMOUNT.test(value) || MARK.test(value)) {
      const isMark = MARK.test(value.trim());
      return { role, note: `${note} ${tax} ${isMark ? value : ''}`.replace(/\s+/g, ' ').trim(), colon: Boolean(colon), value: isMark ? '' : value.trim() };
    }
  }
  return null;
}
export const isSum = (text: string) => roleIn(text) !== null;

export function taxScopeIn(text: string): TaxScope | null {
  if (!/\b(?:tax(?:es)?|gst|vat)\b|कर|जीएसटी/i.test(text)) return null;
  const [inside, outside] = [/\bincl|\bwith\b|\bafter\b|सहित|समेत/i.test(text), /\bexcl|\bextra\b|\bplus\b|\bbefore\b|\bwithout\b|\bnot\b|रहित|अतिरिक्त/i.test(text)];
  return inside === outside ? null : inside ? 'INCLUSIVE' : 'EXCLUSIVE';
}

const GOODS = /^(?:s(?:l|r|erial)?\.?\s*(?:no|n)?\.?|#|items?|(?:item\s+)?description(?:\s+of.*)?|particulars|details(?:\s+of.*)?|(?:name\s+of\s+)?(?:goods|services|products?)(?:\s.*)?|qty|quantity|rate|(?:unit\s+)?price|unit|per|nos|मात्रा|दर|विवरण|क्र\.?(?:सं\.?)?)$/i;
const TAX_TABLE = /^(?:hsn|sac)\b|^tax\s+(?:rate|%)$/i;
const plainHead = ({ text }: Cell) => text.replace(/\s*\([^)]*\)/g, '').trim();
const isHeading = (cell: Cell) => GOODS.test(plainHead(cell)) || TAX_TABLE.test(plainHead(cell)) || /^(?:amount|amt|value|राशि)\.?$/i.test(plainHead(cell)) || roleIn(cell.text)?.value === '';
const hasNumber = (line: Line) => line.some(({ text }) => /\d[\d,]*\.\d{2}\b|^\W*\d[\d,]*\W*$/.test(text));
export const isTableHead = (line: Line) => line.length > 1 && !hasNumber(line) && line.filter(isHeading).length > line.length / 2 && line.some((cell) => GOODS.test(plainHead(cell)));

/** An amount in one or more cells. Numbers that stand further apart than words do are two numbers. */
function readAmount(cells: Cell[]): ReadAmount {
  const words = cells.flatMap((cell) => cell.words);
  const apart = words.some((word, i) => i > 0 && /\d$/.test(words[i - 1]!.text) && /^\d/.test(word.text) && word.x0 - words[i - 1]!.x1 > 0.45 * (word.bottom - word.top));
  return apart ? { ok: false, problem: 'NOT_AN_AMOUNT' } : parseMoney(cells.map(({ text }) => text).join(' '));
}
/** The cells as sums: a currency mark alone belongs to the number behind it. */
function amountsIn(cells: Cell[]): Array<{ cells: Cell[]; raw: string; amount: ReadAmount }> {
  const groups: Cell[][] = [];
  for (const cell of cells) {
    if (/^(?:₹|\$|€|£|Rs\.?|INR|USD|EUR|GBP|AED|रु\.?)$/i.test(groups.at(-1)?.at(-1)?.text ?? '')) groups.at(-1)!.push(cell);
    else groups.push([cell]);
  }
  return groups.map((group) => ({ cells: group, raw: group.map(({ text }) => text).join(' '), amount: readAmount(group) }));
}

export interface Sums { sums: Sum[]; /** What the lines of the bill come to, when all of them can be read. */ items: bigint | null; inWords: Array<{ minor: bigint; raw: string; cells: Cell[] }>; currencies: Array<{ currency: Currency; raw: string; cells: Cell[] }> }

const currencyIn = (text: string): Currency | null => {
  const read = parseMoney(`${text} 0`);
  return read.ok ? read.currency : null;
};

export function sumsOf(lines: Line[]): Sums {
  const sums: Sum[] = [];
  const inWords: Sums['inWords'] = [];
  const currencies: Sums['currencies'] = [];
  let items: bigint | null = null;
  let head: { line: Line; column: Cell | undefined; isOpen: boolean } | null = null;
  let isTaxTable = false;
  let listEnd = -1;

  /** Headings such as "Taxable value, IGST, Total" with one line of sums below them. */
  function readRow(at: number): boolean {
    const line = lines[at]!;
    const heads = line.map((cell) => ({ cell, is: roleIn(cell.text) }));
    if (line.length < 3 || hasNumber(line) || isTableHead(line) || heads.some(({ is, cell }) => is?.value !== '' && !/^(?:hsn|sac)\b/i.test(cell.text) && !labelIn(cell.text))) return false;
    const roles = new Set(heads.map(({ is }) => is?.role));
    if (!roles.has('total') && !roles.has('payable')) return false;
    const [values, after] = [lines[at + 1], lines[at + 2]];
    if (!values || values[0]!.page !== line[0]!.page) return false;
    const under = (row: Line) => amountsIn(row).flatMap((one) => {
      const over = headingOver(line, one.cells.at(-1)!);
      return over && one.amount.ok && roleIn(over.text) ? [{ ...one, over }] : [];
    });
    listEnd = at + 1;
    if (after && under(after).length > 1) {
      while (lines[listEnd + 1] && under(lines[listEnd + 1]!).length > 1) listEnd++;
      return true; // several bills in a list
    }
    for (const { over, ...one } of under(values)) {
      const is = heads.find(({ cell }) => cell === over)!.is;
      if (is) sums.push({ ...one, role: is.role, label: over, note: is.note, noteAt: [over], scope: taxScopeIn(is.note), at: at + 1 });
    }
    return true;
  }

  function readLine(line: Line, at: number): void {
    let found = false;
    line.forEach((label, index) => {
      const is = roleIn(label.text);
      if (!is) return;
      const add = (one: { cells: Cell[]; raw: string; amount: ReadAmount }) => {
        found = true;
        const { sum, note = '' } = one.amount.ok ? {} : (BEHIND.exec(one.raw)?.groups ?? {});
        const amount = sum && taxScopeIn(note) ? parseMoney(sum) : one.amount;
        const own = sum && amount.ok ? { ...one, amount, raw: sum } : one;
        const scope = taxScopeIn(is.note);
        sums.push({ ...own, role: is.role, label, ...(scope || !sum ? { note: is.note, noteAt: [label] } : { note, noteAt: one.cells }), scope: scope ?? taxScopeIn(note), at });
      };
      if (is.value) {
        const spread = label.words.slice(-is.value.split(' ').length);
        const apart = !readAmount([cellOf(label.page, spread)]).ok && parseMoney(is.value).ok;
        return add({ cells: [label], raw: is.value, amount: apart ? { ok: false, problem: 'NOT_AN_AMOUNT' } : parseMoney(is.value) });
      }
      const rest = line.slice(index + 1);
      const end = rest.findIndex((cell) => isSum(cell.text));
      const beside = amountsIn(end < 0 ? rest : rest.slice(0, end));
      if (beside.length === 0 || (!is.colon && !beside.some(({ raw }) => AMOUNT.test(raw)))) return;
      if (beside.length === 1) return add(beside[0]!);

      const read = beside.filter(({ amount }) => amount.ok);
      // Several numbers: the headings of the table say what each one is.
      const under = head ? read.map((one) => ({ one, over: headingOver(head!.line, one.cells.at(-1)!) })) : [];
      const roles = under.map(({ one, over }) => ({ one, role: over && roleIn(over.text)?.role, isLast: over !== null && over === head?.column }));
      const totals = roles.filter(({ role }) => role === 'total');
      const chosen = totals.length > 0 ? totals : roles.filter(({ isLast }) => isLast);
      if (is.role === 'total' && chosen.length === 1) {
        for (const { one, role } of roles) if (one !== chosen[0]!.one && (role === 'base' || role === 'tax' || role === 'charge' || role === 'discount')) sums.push({ ...one, role, label, note: '', noteAt: [], scope: null, at });
        return add(chosen[0]!.one);
      }
      const others = beside.filter((one) => !read.includes(one));
      if (read.length === 1 && others.every(({ raw }) => !/\d/.test(raw) || /^\d+(?:\.\d+)?\s*(?:%|\p{L}+\.?)$/u.test(raw))) return add(read[0]!);
      if (is.role === 'total') add({ cells: rest, raw: rest.map(({ text }) => text).join(' '), amount: { ok: false, problem: 'NOT_AN_AMOUNT' } });
    });
    if (found && head) head.isOpen = false;
    if (found || !head?.isOpen || !head.column) return;
    // A line of the bill: its sum stands in the last column.
    const [sum, ...more] = amountsIn(line).filter(({ cells }) => headingOver(head!.line, cells.at(-1)!) === head!.column);
    if (!sum) return;
    const { amount } = sum;
    if (more.length > 0 || !amount.ok || amount.entry) (items = null), (head.isOpen = false);
    else if (line.length === 1 && items === amount.minor) return; // the sum of these lines, without a label
    else if (line.length === 1) (items = null), (head.isOpen = false);
    else items = (items ?? 0n) + amount.minor;
  }

  lines.forEach((line, at) => {
    for (const cell of line) {
      const [, all] = /^\(?(?:all\s+)?(?:amounts?|figures|values|prices|राशि)\s+(?:are\s+)?(?:in|में)\s+(?:indian\s+)?(\S+?)\.?\)?$/i.exec(cell.text) ?? [];
      const noted = isTableHead(line) || roleIn(cell.text)?.value === '' ? /\(([^)\d]+)\)/.exec(cell.text)?.[1] : undefined;
      const currency = currencyIn(all ?? noted ?? '');
      if (currency) currencies.push({ currency, raw: cell.text, cells: [cell] });
    }
    line.forEach((cell) => {
      if (!IN_WORDS.test(cell.text) || /\btax\b|\bgst\b/i.test(cell.text)) return;
      const beside = cell.text.replace(/^.*?(?:in\s+words|शब्दों\s+में)\s*\)?\s*[:.-]*\s*/i, '');
      const below = beside ? null : cellBelow([[cell], ...lines.slice(at + 1)], 0, cell)?.cell;
      const raw = beside || below?.text || '';
      const minor = amountInWords(raw);
      if (minor !== null) inWords.push({ minor, raw, cells: [below ?? cell] });
    });
    if (at <= listEnd || readRow(at)) return;
    if (isTaxTable) {
      // The tax once more, by kind of goods, with a total of its own.
      if (line.length > 1 && (hasNumber(line) ? amountsIn(line).filter(({ amount }) => amount.ok).length > 1 : line.some(isHeading))) return;
      isTaxTable = false;
    }
    if (line.length > 2 && !hasNumber(line) && !isTableHead(line) && TAX_TABLE.test(plainHead(line[0]!)) && line.filter(isHeading).length > line.length * 0.6) return void (isTaxTable = true);
    if (isTableHead(line)) {
      const columns = line.filter((cell) => /^(?:amount|amt|value|राशि|(?:taxable|total)(?:\s+(?:amount|amt|value))?)\.?$/i.test(plainHead(cell)));
      head = { line, column: columns.findLast((cell) => /amount|amt|value|राशि/i.test(plainHead(cell)) && !/^total/i.test(plainHead(cell))) ?? columns.at(-1), isOpen: true };
      items = null;
      return;
    }
    readLine(line, at);
  });
  return { sums, items, inWords, currencies };
}

const valueOf = ({ amount }: Sum): bigint | null => (amount.ok && !amount.entry ? amount.minor : null);
const size = (minor: bigint) => (minor < 0n ? -minor : minor);
const plus = (sums: Sum[]): bigint | null => sums.reduce<bigint | null>((all, sum) => (all === null || valueOf(sum) === null ? null : all + size(valueOf(sum)!)), 0n);

/** The sums that are the total of the paper, or claim to be. `tax` is a line that shows that tax is part of it. */
export function totalsOf({ sums, items, inWords }: Sums): { totals: Sum[]; tax: Sum | null } {
  const of = (...roles: Role[]) => sums.filter(({ role }) => roles.includes(role));
  const single = of('tax');
  const taxes = single.length > 0 ? single : of('allTaxes').slice(0, 1);
  const [taxed, charged, reduced, rounded] = [plus(taxes), plus(of('charge')), plus(of('discount')), plus(of('roundOff'))];
  /** The parts of the bill, tax among them, come to exactly this sum. */
  function follows(total: Sum): boolean {
    const value = valueOf(total);
    if (value === null || !taxed || charged === null || reduced === null || rounded === null) return false;
    const before = [items, ...of('base').map(valueOf), ...of('total').filter(({ at, scope }) => at < taxes[0]!.at && scope !== 'INCLUSIVE').map(valueOf)].filter((base) => base !== null && base !== value);
    return before.some((base) => [0n, charged].some((more) => [0n, reduced].some((less) => [rounded, -rounded].some((round) => base! + taxed + more - less + round === value))));
  }
  const isOpen = [...of('paid'), ...of('previous')].some((sum) => valueOf(sum) !== 0n);

  let totals = [...of('total'), ...(isOpen ? [] : of('payable'))];
  if (totals.length === 0 && !isOpen) totals = of('due').filter(follows);
  // The total with tax is what an invoice asks for; the one before tax leads up to it.
  if (totals.some(({ scope }) => scope === 'INCLUSIVE')) totals = totals.filter(({ scope }) => scope !== 'EXCLUSIVE');
  const proven = totals.filter(follows);
  if (new Set(proven.map(valueOf)).size === 1) {
    const value = valueOf(proven[0]!);
    totals = totals.filter((total) => valueOf(total) === value || total.at > taxes[0]!.at || total.scope === 'INCLUSIVE');
  } else if (taxed && totals.length > 0) {
    // Tax comes after a sum that says nothing about it: it may be added or be part of it.
    const last = taxes.at(-1)!.at;
    totals = totals.map((total) => (total.scope || total.at >= last || proven.includes(total) || totals.some(({ at }) => at > last) ? total : { ...total, amount: { ok: false, problem: 'NOT_AN_AMOUNT' } }));
  }
  /** A discount, a charge or a round-off between two sums is exactly what they differ by. */
  function leads(from: Sum, to: Sum): boolean {
    const [a, b] = [valueOf(from), valueOf(to)];
    const [more, less, round] = (['charge', 'discount', 'roundOff'] as const).map((role) => plus(of(role).filter(({ at }) => at > from.at && at < to.at)));
    if (a === null || b === null || a === b || more == null || less == null || round == null) return false;
    return [round, -round].some((by) => a + more - less + by === b);
  }
  totals = [...totals, ...of('due').filter((due) => totals.some((total) => leads(total, due)))];
  totals = totals.filter((total) => !totals.some((other) => leads(total, other)));
  // Something below the last total changes it, or another sum is asked for without a reason: then it is not the last word.
  const end = Math.max(...totals.map(({ at }) => at));
  const isChanged = of('charge', 'discount', 'roundOff').some((sum) => sum.at > end && valueOf(sum) !== 0n)
    || (!isOpen && of('due').some((due) => valueOf(due) !== 0n && totals.every((total) => valueOf(total) !== valueOf(due))));
  if (isChanged) totals = totals.map((total) => ({ ...total, amount: { ok: false, problem: 'NOT_AN_AMOUNT' } }));

  const value = totals.length > 0 ? valueOf(totals[0]!) : null;
  const other = value === null ? [] : inWords.filter(({ minor }) => (minor % 100n === 0n ? minor / 100n !== value / 100n : minor !== value));
  return {
    totals: [...totals, ...other.map(({ raw, cells, minor }): Sum => ({ ...totals[0]!, raw, cells, amount: { ok: true, minor, currency: null, entry: null }, scope: null, note: '' }))],
    tax: proven.length > 0 ? taxes[0]! : null,
  };
}
