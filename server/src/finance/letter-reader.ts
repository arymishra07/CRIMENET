/**
 * What a letter says about an invoice in full sentences. Only a sentence in which the writer confirms or states
 * something counts, not one that denies, doubts or repeats what somebody else wrote. A sum is the total only when the
 * words around it say so.
 */
import { DAY, dayIn, plain } from './day.js';
import type { DocumentKind, TaxScope } from './document-reader.js';
import { parseMoney, type ReadAmount } from './money.js';
import { cellOf, type Cell, type Line } from './page-layout.js';
import { taxScopeIn } from './paper-sums.js';

type Text = 'invoiceId' | 'revision' | 'invoiceDate';
export interface Letter {
  kind: { value: DocumentKind; raw: string; cells: Cell[] } | null;
  /** The writer calls it an invoice of their own. */
  isOwn: boolean;
  values: Array<{ field: Text; value: string | null; raw: string; cells: Cell[] }>;
  totals: Array<{ amount: ReadAmount; raw: string; cells: Cell[]; scope: TaxScope | null; scopeText: { raw: string; cells: Cell[] } | null }>;
}

const SIDE = String.raw`(?:incl\w*|excl\w*|with|without|plus|before)(?:\s+of)?(?:\s+all)?(?:\s+applicable)?(?:\s+\d+(?:\.\d+)?\s*%)?\s+(?:gst|tax(?:es)?|vat)(?:\s*@?\s*\d+\s*%)?`;
const TAX = String.raw`(?:${SIDE}|(?:gst|tax(?:es)?|vat)\s+(?:is\s+|are\s+)?(?:incl\w*|excl\w*|extra)|(?:सभी\s+)?(?:जीएसटी|कर|करों)\s+(?:सहित|रहित|अतिरिक्त))`;
const ID = String.raw`(?<id>(?=[^\s,;()]*[\d०-९])[^\s,;()]*[\p{L}\d०-९])`;
const REVISION = String.raw`(?:,?\s*\(?\s*(?:revision|rev\.?|version|संशोधन)\s*(?:no\.?|number|संख्या)?\s*(?<revision>[\d०-९]{1,4})\s*\)?)?`;
const INVOICE = new RegExp(
  String.raw`(?<!\p{L})(?:(?<own>our|हमार[ाेी])\s+)?(?:(?:said|above|tax|gst|sales|कर)\s+)*(?:invoice|bill|बीजक|बिल|चालान|इनवॉइस)\s*\(?(?:(?:bearing\s+)?(?:no\.?|number|#|ref\.?|संख्या|सं\.?|क्रमांक|नंबर)\s*)?:?\s*${ID}\)?${REVISION}(?:,?\s*(?:dated|dt\.?|of|date|दिनांक)\s*:?\s*(?<date>${DAY.replaceAll(String.raw`\d`, '[\\d०-९]')}))?`, 'giu');
const SUM = /(?:(?:Rs\.?|INR|USD|EUR|GBP|AED|₹|\$|€|£|रु\.?)\s*[\d०-९](?:,?[\d०-९])*(?:\.[\d०-९]+)?(?:\s+(?:lakhs?|lacs?|crores?|लाख|करोड़?)(?!\p{L}))?|(?<![\p{L}\d/.-])[\d०-९](?:,?[\d०-९])*(?:\.[\d०-९]{2})?\s+rupees)(?:\s*\/-)?(?:\s*\((?:rupees|rs\.?|inr|रुप)[^)]*\))?/giu;

/** "§" stands for the invoice. */
const AFTER_INVOICE = new RegExp(String.raw`§[\s,]*(?:(?:was|is|has\s+been|had\s+been)\s+)?(?:(?:duly\s+)?(?:raised|issued|made\s+out|drawn|prepared|generated)\s+(?:by\s+us\s+)?(?:(?:on|to)\s+[^§]{3,60}?\s+)?)?(?:for|amount(?:s|ed|ing)\s+to|total(?:s|led|ling)|has\s+an?|having\s+an?|with\s+an?|(?:was\s+|is\s+)?valued\s+at|worth|of\s+value)\s+(?:(?:an?|the)\s+)?(?:(?:total|gross|aggregate|full|invoice)\s+)*(?:(?:sum|amount|value|consideration|total)\s+)?(?:of\s+)?$`, 'iu');
const NAMED_TOTAL = new RegExp(String.raw`(?:^|[\s,(])(?:total(?=\s*,?\s*(?:is|was|being|comes|came|stands|:|\()|\s+of\s+(?:the|our|this|said)\s+(?:said\s+)?(?:invoice|bill)\b)|(?:total\s+)?(?:invoice|bill)\s+(?:amount|value|total)|total\s+(?:amount|value|sum)|value|amount)(?:\s*\(?\s*(?<tax>${TAX})\s*\)?)?(?:\s+of\s+(?:§|(?:the|our|this|that|said)\s+(?:said\s+)?(?:invoice|bill)))?(?:\s*,?\s*\(?\s*(?<more>${TAX})\s*\)?)?\s*,?\s*(?:is|was|being|of|comes\s+to|came\s+to|stands\s+at|:)\s*$`, 'iu');
const HINDI_TOTAL = /§[\s,]*(?:की\s+|का\s+|के\s+लिए\s+)?कुल\s+(?:राशि|मूल्य|योग|रकम)\s*$/u;
/** "Value of" and "amount of" alone count only when it is the invoice they speak of. */
const OF_WHAT = /(?:total|invoice|bill)\s|§|\b(?:the|our|this|said)\s+(?:said\s+)?(?:invoice|bill)\b/i;
const TAX_BEHIND = new RegExp(String.raw`^\s*[,(]?\s*(?:both\s+|all\s+)?(?<tax>${TAX})`, 'iu');

const STATES = /\b(?:we|i)\b(?:\s+(?:hereby|do|also|further|would\s+like\s+to|wish\s+to|can|are\s+pleased\s+to))*\s+(?:confirm|certify|state|declare|verify|affirm|submit|inform)\w*|\b(?:this\s+is\s+to|it\s+is\s+(?:hereby\s+)?)\s*(?:confirm|certif|state|declare|inform|verif)\w*|\bwe\s+(?:have\s+|had\s+)?(?:duly\s+)?(?:issued|raised)\b|(?:पुष्टि|प्रमाणित)\s+(?:कर|की|कि)/i;
const DENIED = /\b(?:not|never|neither|nor|cannot|can't|didn't|wasn't|isn't|deny|denied|false|forged|fake|wrong(?:ly)?|incorrect|should|would\s+have|could|might|approx\w*|about|around|nearly|roughly|almost|if|whether|unless|alleged\w*|purported\w*|claims?|claimed|cancel\w*|instead|revised\s+from)\b|\b(?:no)\b(?!\.)|\bmay\s+(?:be|have)\b|नहीं|लगभग|करीब|यदि|रद्द/i;
const QUOTED = /^(?:you|your|as\s+per\s+your|according\s+to|it\s+is\s+alleged|the\s+(?:police|department|notice|officer))\b|\byou\s+(?:write|ask|say|state|mention|claim|enquire|inquire)\w*\b|\byour\s+(?:letter|notice|query|email|mail)\s+(?:says|states|mentions|asks|claims)\b|^(?:आप|आपके|आपने)(?!\p{L})/iu;
/** An invoice without its number: "our invoice". */
const MENTION = /\b(?<whose>our|the|this|your)\s+(?:said\s+)?(?:tax\s+|gst\s+)?(?:invoice|bill)\b/gi;
const RECEIVED = /\b[Yy]our\s+(?:said\s+|tax\s+|gst\s+)*§|\b(?:received|got|purchased|bought)\s+(?:(?:the|an?|your|goods|material)\s+|(?:under|against|vide)\s+)*§|§[^§]*\b(?:was\s+|were\s+)?received\s+(?:by\s+us|from)\b|§[^§]*\bfrom\s+(?:[Mm]\/s\.?\s+)?\p{Lu}/u;

interface Placed { text: string; cells: Cell[] }
const SALUTATION = /^(?:(?:dear|respected)\s+)?(?:sir|madam|sirs)(?:\s*\/\s*(?:sir|madam))?\s*[,.]?$|^(?:महोदय|महोदया|श्रीमान)\s*[,।]?$/i;

/** The sentences, each with the words it stands on. What stands above the salutation belongs to no sentence. */
function sentencesOf(lines: Line[]): Array<Array<{ word: Cell['words'][number]; page: Cell['page'] }>> {
  const start = lines.findIndex((line) => SALUTATION.test(line.map(({ text }) => text).join(' ')));
  const words = lines.slice(start + 1).flatMap((line) => line.flatMap((cell, i) => cell.words.map((word, at) => ({ word, page: cell.page, starts: i === 0 && at === 0 }))));
  const sentences: Array<typeof words> = [[]];
  words.forEach((one, i) => {
    const before = words[i - 1]?.word.text ?? '';
    const ends = /[.!?।]["”)]*$/.test(before) && !/^\(?(?:no|nos|rs|dt|m\/s|mr|mrs|ms|dr|co|ltd|pvt|st|ref|rev|inv|sr|\p{L})\.$/iu.test(before);
    // Without a salutation a heading or an address can stand before the first sentence.
    const isApart = start < 0 && one.starts && /^\p{Lu}/u.test(one.word.text) && !/[,\p{Ll}]$/u.test(before);
    if (i > 0 && ((ends && /^["“(]?[\p{Lu}\p{Lo}\d]/u.test(one.word.text)) || isApart)) sentences.push([]);
    sentences.at(-1)!.push(one);
  });
  return sentences.filter((sentence) => sentence.length > 2);
}

export function readLetter(lines: Line[]): Letter {
  const letter: Letter = { kind: null, isOwn: false, values: [], totals: [] };
  let isAnswer = false;
  for (const words of sentencesOf(lines)) {
    let text = '';
    const at = words.map(({ word }) => {
      const from = text.length + (text ? 1 : 0);
      text += `${text ? ' ' : ''}${word.text.normalize('NFC')}`;
      return { from, to: text.length };
    });
    const placed = (from: number, to: number): Placed => {
      const on = words.filter((_, i) => at[i]!.to > from && at[i]!.from < to);
      return { text: text.slice(from, to), cells: [cellOf(on[0]!.page, on.filter(({ page }) => page === on[0]!.page).map(({ word }) => word))] };
    };
    const states = STATES.exec(text);
    if (QUOTED.test(text) && !(states && /^your|^with|^as/i.test(text) && states.index > 0 && !/\byou\s/i.test(text.slice(0, states.index)))) continue;
    if (!states && !isAnswer) continue;

    const start = states?.index ?? 0;
    const invoices = [...text.matchAll(INVOICE)].filter(({ index }) => index >= start || /पुष्टि|प्रमाणित/.test(text));
    const short = (from: number, to: number) => {
      let part = text.slice(from, to);
      for (const { 0: whole, index } of [...invoices].reverse()) if (index >= from && index < to) part = `${part.slice(0, index - from)}§${part.slice(index - from + whole.length)}`;
      return part;
    };
    const whole = short(start, text.length);
    const mentions = [...whole.matchAll(MENTION)].map(({ groups }) => groups!.whose!.toLowerCase());
    if (RECEIVED.test(whole.replace(MENTION, '$1 §'))) return { kind: null, isOwn: false, values: [], totals: [] }; // written by the one who got the invoice
    if (DENIED.test(whole)) continue;

    if (states && (invoices.length > 0 || (mentions.length > 0 && /confirm|certif|verif/i.test(states[0])))) {
      isAnswer = true;
      letter.kind ??= { value: 'SUPPLIER_CONFIRMATION', raw: states[0], cells: placed(states.index, states.index + states[0].length).cells };
    }
    if (mentions.includes('our') || invoices.some(({ groups }) => groups!.own) || /\b(?:issued|raised|prepared|generated)\s+by\s+us\b|\bwe\s+(?:have\s+|had\s+)?(?:duly\s+)?(?:issued|raised)\b/i.test(whole)) letter.isOwn = true;
    for (const { groups, index, 0: raw } of invoices) {
      const { id, revision, date } = groups!;
      const add = (field: Text, own: string | undefined, value: (own: string) => string | null) => {
        if (!own) return;
        const from = index + raw.lastIndexOf(own);
        letter.values.push({ field, raw: own, value: value(own), cells: placed(from, from + own.length).cells });
      };
      add('invoiceId', id, (own) => plain(own).toUpperCase());
      add('revision', revision, (own) => String(Number(plain(own))));
      add('invoiceDate', date, dayIn);
    }

    let last = start;
    for (const { 0: raw, index } of text.matchAll(SUM)) {
      if (index < start) continue;
      const before = short(last, index);
      last = index + raw.length;
      const label = NAMED_TOTAL.exec(before);
      if (!AFTER_INVOICE.test(before) && !HINDI_TOTAL.test(before) && !(label && OF_WHAT.test(label[0]) && !/\b(?:gst|tax|balance|advance|payment|paid|due|taxable)\s*$/i.test(before.slice(0, label.index + 1)))) continue;
      const behind = TAX_BEHIND.exec(text.slice(last));
      // One phrase behind the last of several sums can speak of all of them.
      const own = label?.groups?.tax ?? label?.groups?.more;
      const tax = own ?? behind?.groups?.tax;
      const from = own ? text.lastIndexOf(tax!, index) : last + (behind ? behind[0].length - behind.groups!.tax!.length : 0);
      letter.totals.push({
        amount: parseMoney(raw.replace(/\s+rupees/i, '')), raw, cells: placed(index, last).cells, scope: tax ? taxScopeIn(tax) : null,
        scopeText: tax ? { raw: tax, cells: placed(from, from + tax.length).cells } : null,
      });
    }
  }
  return letter;
}
