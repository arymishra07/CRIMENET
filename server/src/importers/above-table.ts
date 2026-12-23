/** What a bank or an operator prints above and below the table: whose account it is, which days it covers. It is shown and offered, never stored unasked. */
import { isRuler } from './find-heading.js';
import { readWhen } from './read-when.js';
import type { TableRow } from './table.js';

export interface TableDetails {
  accountNumber?: string;
  ifsc?: string;
  bankName?: string;
  holderName?: string;
  /** The number a call list belongs to. */
  phone?: string;
  /** The period as it is printed. */
  from?: string;
  to?: string;
}

const LINES_SHOWN = 40;

/** The first four letters of an IFSC are the bank's own. */
const BANKS: Record<string, string> = {
  AUBL: 'AU Small Finance Bank', BARB: 'Bank of Baroda', BDBL: 'Bandhan Bank', BKID: 'Bank of India', CBIN: 'Central Bank of India', CIUB: 'City Union Bank',
  CNRB: 'Canara Bank', CSBK: 'CSB Bank', DBSS: 'DBS Bank', DCBL: 'DCB Bank', DLXB: 'Dhanlaxmi Bank', FDRL: 'Federal Bank', HDFC: 'HDFC Bank', IBKL: 'IDBI Bank',
  ICIC: 'ICICI Bank', IDFB: 'IDFC FIRST Bank', IDIB: 'Indian Bank', INDB: 'IndusInd Bank', IOBA: 'Indian Overseas Bank', JAKA: 'Jammu and Kashmir Bank',
  KARB: 'Karnataka Bank', KKBK: 'Kotak Mahindra Bank', KVBL: 'Karur Vysya Bank', MAHB: 'Bank of Maharashtra', PSIB: 'Punjab and Sind Bank',
  PUNB: 'Punjab National Bank', RATN: 'RBL Bank', SBIN: 'State Bank of India', SIBL: 'South Indian Bank', UBIN: 'Union Bank of India', UCBA: 'UCO Bank',
  UTIB: 'Axis Bank', YESB: 'Yes Bank',
};

const DAY = String.raw`\d{1,2}(?:st|nd|rd|th)?[\s/.-]*(?:\d{1,2}|[A-Za-z]{3,9})[\s/.,-]+\d{2,4}|\d{4}-\d\d-\d\d`;
const PERIOD = new RegExp(String.raw`(?<!\d)(${DAY})\s*(?:to|-|–|and|till|upto|up to|से|:|\s)\s*(?:to\s*(?:date)?\s*:?\s*)?(${DAY})(?!\d)`, 'i');
const ACCOUNT = /(?:\b(?:a\/?c|acct?\.?|account)\b[^:\d]{0,25}|खाता\s*(?:संख्या|नंबर|क्रमांक)\s*)[:\-.#=\s]*([\dXx*]{6,20})(?!\d)/i;
const PHONE = /(?:msisdn|mobile|phone|target|subscriber|cdr\s*(?:of|for)|number|\bno\b)[^\d+]{0,25}(\+?\d{10,13})(?!\d)/i;
const NAMED = /(?:(?:account\s*holder|customer|a\/c\s*holder|subscriber|holder)(?:'s)?\s*(?:name)?|^\s*name|खाताधारक(?:\s*का\s*नाम)?)\s*[:\-]\s*(?:name\s*[:\-]\s*)?([\p{L}\p{M}][\p{L}\p{M} .,'&/()-]{2,80})/iu;
const TITLED = /^\s*((?:MR|MRS|MS|M\/S|SHRI|SMT|KUM|DR)\b\.?\s*[A-Z][A-Z .'&-]{2,60})\s*$/;
const BANK = /\b((?:[A-Z][A-Za-z.&-]*\s+){1,4}BANK(?:\s+OF\s+[A-Z]+|(?:\s+LTD\.?|\s+LIMITED))?|(?:STATE\s+|CENTRAL\s+)?BANK\s+OF\s+[A-Z]+|PUNJAB\s+AND\s+SIND\s+BANK)\b/i;

const lineOf = ({ cells }: TableRow) => cells.map((cell) => cell.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** The words of one line in the order they stand, for the officer to read. */
export const linesShown = (rows: TableRow[]) => rows.filter(({ cells }) => !isRuler(cells)).slice(0, LINES_SHOWN).map((row) => lineOf(row).join(' · '));

export function detailsOf(rows: TableRow[], fileType: 'CDR' | 'BANK_STATEMENT'): TableDetails {
  const found: TableDetails = {};
  const keep = (key: keyof TableDetails, value: string | undefined) => {
    const text = value?.trim().replace(/[\s,.:-]+$/, '');
    if (text) found[key] ??= text;
  };
  for (const row of rows) {
    const cells = lineOf(row);
    const line = cells.join(' ');
    if (fileType === 'BANK_STATEMENT') {
      const account = ACCOUNT.exec(line)?.[1];
      // Banks print X over most of the digits. Such a number is shown with its line, but it names no account.
      if (account && /^\d+$/.test(account)) keep('accountNumber', account);
      keep('ifsc', /\b([A-Z]{4}0[A-Z0-9]{6})\b/.exec(line)?.[1]);
      for (const cell of [...cells, line]) {
        keep('holderName', NAMED.exec(cell)?.[1] ?? TITLED.exec(cell)?.[1]);
        keep('bankName', BANK.exec(cell)?.[1]);
      }
    } else {
      keep('phone', PHONE.exec(line)?.[1]);
      for (const cell of [...cells, line]) keep('holderName', NAMED.exec(cell)?.[1]);
    }
    const [, from, to] = PERIOD.exec(line) ?? [];
    const isDay = (text: string | undefined) => text !== undefined && 'utc' in readWhen(text, undefined, { order: 'DMY' }, undefined, Infinity);
    if (isDay(from) && isDay(to)) {
      keep('from', from);
      keep('to', to);
    }
  }
  if (found.ifsc && BANKS[found.ifsc.slice(0, 4)]) found.bankName = BANKS[found.ifsc.slice(0, 4)];
  return found;
}
