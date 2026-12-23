/** What the papers call things, in English and Hindi. Every pattern is for a whole cell, never for words inside a sentence. */
import type { DocumentKind, Field } from './document-reader.js';
import type { Cell, Line } from './page-layout.js';

type LabelField = Exclude<Field, 'total'> | 'numberAndDate' | 'documentId' | 'documentDate' | 'version' | 'other';
export interface Label { field: LabelField; pattern: RegExp; /** What a value looks like where no colon stands between the two. */ bare: RegExp | null }

const PARTY = String.raw`(?:supplier|seller|vendor)`;
const BILL = String.raw`(?:(?:tax|gst|our)\s+)?(?:invoice|bill|inv|cash\s+memo)\.?`;
const HINDI_BILL = '(?:कर\\s+)?(?:बीजक|चालान|बिल|इनवॉइस|इनवॉयस)';
const NUMBER = '(?:no|nos|number|num|id|ref(?:erence)?|serial\\s+(?:no|number))';
const HINDI_NUMBER = '(?:सं|संख्या|क्र|क्रमांक|नं|नंबर)';
const HINDI_DATE = '(?:दिनांक|तारीख|तिथि)';
const DATE = /^(?:[\d०-९]|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s\d)/i;

/** A dash behind a label is no minus; before a sum it could be one. */
export const compile = (label: string, colon = String.raw`[:=]|[-–—](?=\s)`) => new RegExp(
  String.raw`^(?:${label.normalize('NFC')})(?![\p{L}\p{M}\d])(?:\.|[०॰](?=[\s:]))?` +
  // "(including GST)", "(incl. 18% GST)", "incl. GST", "before tax", "(INR)"
  String.raw`(?:\s*\((?<note>(?:[^)\d०-९]|[\d०-९]+(?:\.\d+)?\s*%)*)\)|\s+(?<tax>(?:incl\w*\.?|excl\w*\.?|before|after|with|without|plus)(?:\s+of)?(?:\s+all)?(?:\s+[\d.]+\s*%)?\s+(?:tax(?:es)?|gst|vat))(?![\p{L}]))?` +
  String.raw`\s*(?<colon>${colon})?\s*(?<value>.*)$`, 'iu');

const LABELS: Array<[LabelField, string, RegExp | null]> = [
  ['kind', String.raw`document(?:\s+type)?|type\s+of\s+document|दस्तावेज़`, null],
  ['issuer', String.raw`issued\s+by|issuer|sold\s+by|billed\s+by|${PARTY}(?:'s)?(?:\s+name)?|name\s+of\s+(?:the\s+)?(?:${PARTY}|firm|company)|(?:firm|company)(?:'s)?\s+name|(?:विक्रेता|आपूर्तिकर्ता|फर्म|दुकान)\s+का\s+नाम|विक्रेता|आपूर्तिकर्ता`, null],
  ['issuerTaxId', String.raw`(?:(?:${PARTY}|our)(?:'s)?\s+)?(?:gstin(?:\s*/\s*uin)?(?:\s+(?:no|number))?|gst\s*(?:no|number|reg(?:istration|n)?\.?\s*(?:no|number)))(?:\s+of\s+(?:the\s+)?${PARTY})?|जीएसटी\s*(?:पंजीकरण\s*)?${HINDI_NUMBER}|जीएसटीआईएन|जीएसटीएन`, /^\d{2}[A-Z]{5}/],
  ['numberAndDate', String.raw`${BILL}\s*${NUMBER}\.?\s*(?:&|and|/)\s*(?:date|dt)|${HINDI_BILL}\s*${HINDI_NUMBER}\.?\s*(?:एवं|व|और|/)\s*${HINDI_DATE}`, /^\S*\d/],
  ['invoiceDate', String.raw`${BILL}\s*(?:date|dt)|date\s+of\s+(?:the\s+)?(?:invoice|bill)|${HINDI_BILL}\s*(?:की\s+|का\s+)?${HINDI_DATE}`, DATE],
  ['invoiceId', String.raw`(?:against\s+)?${BILL}\s*${NUMBER}|${HINDI_BILL}\s*${HINDI_NUMBER}`, /^\S*[\d०-९]/],
  ['invoiceId', String.raw`${BILL}(?=\s*#)`, /^#\s?\S*\d/],
  ['invoiceId', String.raw`(?:against\s+|for\s+)?invoice`, null],
  ['documentId', String.raw`document\s*${NUMBER}`, /^\S*\d/],
  ['documentDate', String.raw`document\s*(?:date|dt)`, DATE],
  ['revision', String.raw`(?:(?:invoice|bill)\s+)?(?:revision|rev)(?:\.?\s*(?:no|number))?|संशोधन(?:\s*${HINDI_NUMBER})?`, /^[\d०-९]+$/],
  ['version', String.raw`version(?:\s*(?:no|number))?`, /^\d+$/],
  ['currency', String.raw`currency|मुद्रा`, /^(?:INR|USD|EUR|GBP|AED)$/],
  ['taxScope', String.raw`(?:tax|gst)\s+(?:scope|basis|treatment)`, null],
  ['rounding', String.raw`rounding(?:\s+(?:policy|rule))?`, null],
];
/** Papers beside the invoice that have a number, and mostly a date, of their own. */
const OTHER_PAPER = String.raw`(?:(?:buyer|customer|supplier|your|our)(?:'s)?\s+)?(?:(?:purchase|sales|work|supply|delivery)\s+)?(?:order|p\.?\s?o|so|delivery\s+note|challan|dispatch(?:\s+doc(?:ument)?)?|despatch(?:\s+doc(?:ument)?)?|e-?\s?way\s+bill|l\.?r|r\.?r|lorry\s+receipt|gr|bill\s+of\s+lading|ack(?:nowledgement)?|irn|contract|agreement|quotation|estimate|indent|letter|receipt|cheque|utr|transaction|original\s+(?:invoice|bill)|previous\s+(?:invoice|bill)|आदेश|ऑर्डर|ई-?\s?वे\s+बिल|पत्र|रसीद)`;
const OTHERS = [
  String.raw`${OTHER_PAPER}\.?(?:\s*(?:${NUMBER}|#|${HINDI_NUMBER}))?\.?(?:\s*(?:&|and|/)?\s*(?:date|dt|dated|${HINDI_DATE}))?`,
  String.raw`(?:buyer|customer|client|consignee|consignor|recipient|receiver|purchaser|party)(?:'s)?(?:\s+(?:name|details|address|id|code|ref|gstin))?|(?:bill(?:ed)?|ship(?:ped)?|sold|deliver(?:ed)?|invoiced?)\s+to|क्रेता|खरीदार|ग्राहक(?:\s+का\s+नाम)?`,
  String.raw`(?:due|delivery|supply|dispatch|despatch|payment|removal|print(?:ed)?|period|ship(?:ping|ment)?|expiry|valid(?:ity)?|billing|start|end|from|to|service)\s*(?:date|on|period)|date\s+(?:and\s+time\s+)?of\s+(?:supply|dispatch|delivery|removal|payment|printing)|valid\s+(?:till|until|upto)|देय\s+तिथि`,
  String.raw`(?:mode\s*/\s*)?(?:payment\s+terms|terms\s+of\s+(?:payment|delivery)|terms)|place\s+of\s+supply|state(?:\s+(?:name|code))?|code|destination|transport(?:er)?(?:\s+name)?|vehicle(?:\s+(?:no|number))?|other\s+references?|(?:supplier|buyer)(?:'s)?\s+ref|reference(?:\s+no)?|ref(?:\s+no)?|category|status(?:\s+in\s+our\s+books)?`,
  String.raw`(?:(?:billing|shipping|delivery|registered|office)\s+)?address|phone|mobile|mob|tel|ph|e-?mail|website|pan|cin|tan|udyam|fssai|bank(?:\s+name)?|branch|ifsc|(?:bank\s+)?(?:account|a/c)(?:\s+(?:no|number|name))?|hsn(?:\s*/\s*sac)?|irn|पता|फोन|मोबाइल|बैंक|खाता`,
];

const entry = (field: LabelField, label: string, bare: RegExp | null): Label => ({ field, pattern: compile(label), bare });
export const FIELDS: Label[] = LABELS.map((one) => entry(...one));
export const OTHER: Label[] = OTHERS.map((one) => entry('other', one, null));
/** A plain date is the date of the invoice only on an invoice. */
export const DATE_LABEL = entry('invoiceDate', String.raw`date|dated|dt|${HINDI_DATE}`, DATE);
export const ISSUE_DATE = entry('invoiceDate', String.raw`issue\s+date|date\s+of\s+issue|issued\s+on|जारी\s+${HINDI_DATE}`, DATE);
const ALL = [...FIELDS, ISSUE_DATE, DATE_LABEL, ...OTHER];

/** "Supplier reply" is no label: what follows one stands after a colon, in the next cell, or looks like its value. */
export function isLabel(text: string, { pattern, bare }: Label): boolean {
  const match = pattern.exec(text)?.groups;
  return Boolean(match && (!match.value || match.colon || bare?.test(match.value)));
}
/** Any label, known or not, ends in a colon. */
export const looksLikeLabel = (text: string) => /[:：]\s*$/.test(text) || labelIn(text) !== null;
export const labelIn = (text: string, among = ALL): Label | null => among.find((label) => isLabel(text, label)) ?? null;
/** An order, a challan or another paper than this one, wherever the words stand. */
export const namesOtherPaper = (text: string) => !labelIn(text, FIELDS)
  && /(?<![\p{L}\d])(?:order|p\.?\s?o|challan|delivery|dispatch|despatch|l\.?\s?r|r\.?\s?r|receipt|way\s+bill|ack\w*|irn|contract|agreement|quotation|estimate|indent|letter|cheque|utr|transaction|ref\w*|due|आदेश|ऑर्डर|पत्र|रसीद|चालान)(?![\p{L}\d])/iu.test(text);

const ABOUT_INVOICE = String.raw`(?:\s+(?:of|on|to|about|regarding|for)\s+(?:(?:an?|the|our|your)\s+)?(?:tax\s+)?(?:invoice|bill|document)(?:\s+(?:total|details|value|verification))?)`;
const TITLES: Array<[RegExp, DocumentKind | null]> = [
  // Papers that look like an invoice and ask for no payment, or for another one.
  [/^(?:credit|debit)\s+note$|^(?:pro-?\s?forma|performa)(?:\s+(?:invoice|bill))?$|^(?:quotation|estimate)$|^(?:purchase|sales|work|delivery)\s+order$|^delivery\s+(?:challan|note)$|^(?:account\s+statement|statement\s+of\s+accounts?)$|^(?:कोटेशन|क्रेडिट\s+नोट|डेबिट\s+नोट)$/i, null],
  [/^(?:(?:tax|gst|commercial|retail|sales?|e-?)\s*-?\s*)*(?:invoice|bill)(?:\s*(?:cum|\/)\s*(?:delivery\s+)?challan)?$|^(?:(?:tax\s+)?invoice\s*(?:cum|\/)\s*)?bill\s+of\s+supply$|^cash\s+(?:memo|bill)$|^(?:(?:कर|जीएसटी|विक्रय|नकद)\s+)?(?:बीजक|चालान|बिल|इनवॉइस|इनवॉयस)$/i, 'INVOICE'],
  [new RegExp(String.raw`^${PARTY}(?:'s)?\s+(?:confirmation|reply|response|verification|declaration|certificate)${ABOUT_INVOICE}?$|^${PARTY}(?:'s)?\s+statement${ABOUT_INVOICE}$|^(?:confirmation|reply|response|declaration|certificate|answer)\s+(?:of|by|from)\s+(?:the\s+)?${PARTY}${ABOUT_INVOICE}?$|^statement\s+(?:of|by|from)\s+(?:the\s+)?${PARTY}${ABOUT_INVOICE}$|^(?:invoice|total)\s+confirmation$|^confirmation\s+of\s+(?:the\s+|our\s+)?(?:invoice|bill)(?:\s+(?:total|details|value))?$|^(?:आपूर्तिकर्ता|विक्रेता)\s+(?:की\s+पुष्टि|का\s+(?:उत्तर|जवाब))$`, 'i'), 'SUPPLIER_CONFIRMATION'],
  [/^(?:bank\s+)?payment\s+(?:advice|receipt|confirmation|voucher)$|^भुगतान\s+(?:रसीद|सूचना)$/i, 'PAYMENT'],
];
const titleOf = (text: string) => TITLES.find(([title]) => title.test(text.replace(/\s*\([^)]*\)$/, '').trim()));
export const isTitle = (text: string) => titleOf(text) !== undefined;
export const kindOf = (text: string) => titleOf(text)?.[1] ?? null;

const TITLE_LINES = 10;
/** The titles of a paper. In a line with other cells the word alone can also be a label or a heading. */
export function titlesOf(lines: Line[]): Cell[] {
  const top = lines.slice(0, TITLE_LINES);
  const alone = top.flatMap((line) => (line.length === 1 && isTitle(line[0]!.text) ? line : []));
  const beside = top.flatMap((line, at) => (line.length < 2 ? [] : line.filter((cell, i) => {
    const next = line[i + 1]?.text ?? '';
    return (kindOf(cell.text) || (at === 0 && isTitle(cell.text))) && (at === 0 || / /.test(cell.text) || /^#\s?\S*\d/.test(next)) && (at === 0 || !/^[^#\s]*\d/.test(next));
  })));
  return [...alone, ...beside];
}
