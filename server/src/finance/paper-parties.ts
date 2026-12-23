/** Who sells and who buys on a paper. A name counts as the issuer's only when its place or its tax number shows that. */
import { heightOf, type Cell, type Line } from './page-layout.js';
import { FIELDS, isTitle, labelIn } from './paper-labels.js';
import { isTableHead, isSum } from './paper-sums.js';

const NAMED = String.raw`(?:'s)?(?:\s+(?:details|name|information))?`;
const MORE = String.raw`(?:\s*\([^)]*\))?\s*(?:[:,]\s*(?<name>.*)|[-–—])?$`;
const SELLER = new RegExp(String.raw`^(?:(?:details\s+of\s+)?(?:the\s+)?(?:supplier|seller|vendor|service\s+provider)${NAMED}|from|(?:billed|sold)\s+by|bill\s+from|विक्रेता|आपूर्तिकर्ता)${MORE}`, 'iu');
const BUYER = new RegExp(String.raw`^(?:(?:details\s+of\s+)?(?:the\s+)?(?:buyer|customer|client|consignee|recipient|receiver|purchaser|party)${NAMED}|(?:bill(?:ed)?|ship(?:ped)?|sold|deliver(?:ed)?|invoiced?)\s+to|(?:billing|shipping|delivery)\s+address|to|name|m/s\.?|क्रेता|खरीदार|ग्राहक|प्राप्तकर्ता|सेवा\s+में|नाम)(?:\s+(?:का\s+नाम|का\s+विवरण))?${MORE}`, 'iu');
export const isBuyerWord = (text: string) => /\b(?:buyer|customer|client|consignee|recipient|receiver|purchaser|party|bill(?:ed)? to|ship(?:ped)? to)\b|क्रेता|खरीदार|ग्राहक/i.test(text);

interface Party { side: 'seller' | 'buyer'; heading: Cell; /** Beside the heading itself. */ name: string | null; cells: Cell[] }

/** The cells that belong to a heading such as "Bill to": below it, as far as the next heading beside it. */
export function partiesOf(lines: Line[], isReply: boolean): Party[] {
  return lines.flatMap((line, at) => line.flatMap((heading, i): Party[] => {
    const [seller, buyer] = [SELLER.exec(heading.text), BUYER.exec(heading.text)];
    // A plain "Name" is that of the buyer on a bill, and of the writer on a reply.
    if ((!seller && !buyer) || (isReply && /^(?:name|नाम)/i.test(heading.text))) return [];
    const right = line[i + 1]?.x0 ?? Infinity;
    const cells: Cell[] = [];
    let last = heading;
    for (const next of lines.slice(at + 1, at + 9)) {
      if (next[0]!.page !== heading.page || next[0]!.top - last.bottom > 3.5 * heightOf(heading) || isTableHead(next)) break;
      const own = next.filter((cell) => cell.x1 > heading.x0 - heightOf(heading) && cell.x0 < right - heightOf(heading));
      if (own.some(({ text }) => SELLER.test(text) || BUYER.test(text) || isTitle(text) || isSum(text) || /^(?:invoiceId|numberAndDate|invoiceDate|revision|documentId)$/.test(labelIn(text, FIELDS)?.field ?? ''))) break;
      cells.push(...own);
      last = next[0]!;
    }
    return [{ side: seller ? 'seller' : 'buyer', heading, name: (seller ?? buyer)!.groups!.name?.trim() || null, cells }];
  }));
}

const TAX_NUMBER = /\d{2}[A-Z]{5}\d{4}[A-Z]/;
/** Stands above or around the name in a letterhead. */
const AROUND = /^\(?(?:original|duplicate|triplicate|quadruplicate|extra|office|customer)\b.*\)?$|\bnamah?\b|^[|॥]|^(?:shree?|shri|sri)\s+(?:ganesh\w*|ganapat\w*)\b|नमः|^ॐ|^(?:mob(?:ile)?|ph(?:one)?|tel|cell|e-?mail|www|https?|cin|pan|page|composition|reverse\s+charge|subject\s+to)\b|@\S+\.\w/i;
const TRADE = /^(?:dealers?|manufacturers?|suppliers?|wholesalers?|retailers?|traders?|stockists?|distributors?|importers?|exporters?|authori[sz]ed|all\s+kinds?|deals?\s+in|specialists?|an?\s+iso|regd|registered|since)\b/i;
const ADDRESS = /^\d|\d{6}|\b(?:road|street|nagar|marg|lane|sector|plot|floor|near|opp|dist|district|p\.?o|pin|village|colony|state)\b/i;
const GOES_ON = /^(?:and\b|&|\(?(?:private|pvt|limited|ltd|llp|inc|co)\b)/i;

const isName = (text: string) => (text.match(/\p{L}/gu)?.length ?? 0) >= 3 && !/[,&-]$|\band$|[:=]/i.test(text) && !ADDRESS.test(text) && !TRADE.test(text) && !TAX_NUMBER.test(text) && text.split(' ').length <= 8;

/** The name in what a paper gives as its seller. Null: something else stands in one run with it. */
export function nameIn(text: string): string | null {
  const name = text.replace(/^m\/s\.?\s+/i, '');
  if (!/[\p{L}\d]/u.test(name)) return null;
  const parts = name.split(/\s*,\s*/);
  if (parts.length === 1 || /&|\b(?:co|company|sons|bros|brothers|ltd|limited|llp|inc)\b\.?$/i.test(parts.at(-1)!)) return name;
  // "Name, 7 Lake Road": what stands before the address is the name when it is one part.
  return parts.length === 2 && /^\d/.test(parts[1]!) ? parts[0]! : null;
}

interface NamedIssuer { raw: string; value: string | null; cells: Cell[] }
const named = (cell: Cell): NamedIssuer => ({ raw: cell.text, value: nameIn(cell.text), cells: [cell] });

/** Of the party called seller. "From" and "To" are also places, so without a tax number they say nothing. */
export function sellerOf(parties: Party[]): NamedIssuer[] {
  return parties.filter(({ side }) => side === 'seller').flatMap(({ heading, name, cells }) => {
    if (name || !cells.some(({ text }) => TAX_NUMBER.test(text))) return []; // a name beside its label is read as a labelled value
    const first = cells.find(({ text }) => !TAX_NUMBER.test(text) && !labelIn(text) && /\p{L}{2}/u.test(text));
    return first && isName(first.text) && heading.page === first.page ? [named(first)] : [];
  });
}

/** Names that differ only in capitals, spaces or punctuation are the same. */
export const sameName = (name: string): string => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

const SIGNED = /^for\s+(?:m\/s\.?\s+)?(?<name>\p{Lu}.{2,})$/iu;
/** "For Sagar Paints", with the place for a signature below. A buyer can sign too, and is left out. */
export function signersOf(lines: Line[], parties: Party[]): NamedIssuer[] {
  const buyers = new Set(parties.filter(({ side }) => side === 'buyer').flatMap(({ name, cells }) => [name ?? '', ...cells.map(({ text }) => text)]).map(sameName));
  return lines.flatMap((line, at) => line.flatMap((cell) => {
    const name = SIGNED.exec(cell.text)?.groups!.name;
    if (!name || buyers.has(sameName(name)) || !name.split(' ').every((word) => /^[^\p{Ll}]|^(?:and|of|the)$/u.test(word))) return [];
    const isSigned = lines.slice(at + 1, at + 6).some((below) => below.some(({ text }) => /signatory|signature|proprietor|partner|manager|director|prop\./i.test(text)));
    return isSigned ? [{ raw: name, value: name, cells: [cell] }] : [];
  }));
}

/**
 * The name in the letterhead, when the tax number that is not the buyer's stands under it, or when the paper is signed
 * for that name. `taken` are cells that are known to be something else.
 */
export function letterheadOf(lines: Line[], parties: Party[], taxNumber: Cell | null, signers: NamedIssuer[], taken: Set<Cell>): NamedIssuer | null {
  const inParty = new Set(parties.flatMap(({ heading, cells }) => [heading, ...cells]));
  const end = lines.findIndex((line, i) => i > 11 || line[0]!.page !== lines[0]![0]!.page || isTableHead(line));
  const free = lines.slice(0, end < 0 ? lines.length : end).map((line) => line.filter((cell) =>
    !inParty.has(cell) && !taken.has(cell) && !isTitle(cell.text) && !AROUND.test(cell.text) && !TAX_NUMBER.test(cell.text) && !labelIn(cell.text) && /\p{L}{2}/u.test(cell.text)));
  const signed = free.flat().find(({ text }) => isName(text) && signers.some(({ value }) => sameName(text) === sameName(value!)));
  const at = taxNumber ? lines.findIndex((line) => line.includes(taxNumber)) : -1;
  if (!taxNumber || at < 0 || at >= free.length) return signed ? named(signed) : null;

  const middle = ({ x0, x1 }: Cell) => (x0 + x1) / 2;
  const fits = (cell: Cell, line: Line) => line.length === 1 || Math.abs(cell.x0 - taxNumber.x0) < 3 * heightOf(cell) || Math.abs(middle(cell) - middle(taxNumber)) < 40;
  const above = free.slice(0, at + 1).flatMap((cells, i) => cells.filter((cell) => fits(cell, lines[i]!)));
  const [largest, next] = free.flat().sort((a, b) => heightOf(b) - heightOf(a));
  const stands = largest && next && heightOf(largest) > 1.25 * heightOf(next);
  const name = stands ? largest : above[0];
  if (!name || !isName(name.text)) return signed ? named(signed) : null;
  const below = free.flat().find((cell) => cell.top > name.top && Math.abs(cell.x0 - name.x0) < 3 * heightOf(cell));
  return below && GOES_ON.test(below.text) ? null : named(name);
}
