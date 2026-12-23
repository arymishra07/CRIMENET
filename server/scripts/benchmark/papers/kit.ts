/** What the invented papers are drawn with. It knows nothing about any reader or rule. */
import PDFDocument from 'pdfkit';
import { buffer } from 'node:stream/consumers';
import type { Line, Look } from '../../../test/fixtures/finance/make-documents.js';

/** What stands on a paper, for the comparison afterwards. A field that is not printed is left out. */
export interface Truth {
  kind?: 'INVOICE' | 'SUPPLIER_CONFIRMATION' | 'PAYMENT';
  issuer?: string;
  issuerTaxId?: string;
  invoiceId?: string;
  revision?: string;
  /** Year-month-day. */
  invoiceDate?: string;
  /** In minor units. */
  total?: string;
  currency?: string;
  taxScope?: 'INCLUSIVE' | 'EXCLUSIVE';
}
export interface Place { page: number; /** From the top, in points: where the line of the total begins and ends. */ top: number; bottom: number; left: number; right: number }
export interface Drawn { id: string; family: string; bytes: Buffer; truth: Truth; totalAt: Place | null }

export interface Paper { id: string; family: string; pages: Line[][]; look?: Look; truth: Truth; /** The text of the total, exactly as it is printed. */ totalText?: string }

/** Writes a line on one base line and returns its width. The Hindi font has no Latin letters, so each script gets its own. */
export function write(pdf: PDFKit.PDFDocument, text: string, x: number, top: number, font: string, hindiFont: string, show = true): number {
  let at = x;
  const base = top + pdf.font(font).heightOfString('X') * 0.75;
  for (const run of text.split(/([\u0900-\u097f₹\u200c\u200d]+(?:[ ,./]*[\u0900-\u097f₹\u200c\u200d]+)*)/)) {
    if (!run) continue;
    pdf.font(/[\u0900-\u097f₹]/.test(run) ? hindiFont : font);
    if (show) pdf.text(run, at, base, { lineBreak: false, baseline: 'alphabetic' });
    at += pdf.widthOfString(run);
  }
  return at - x;
}

export async function draw({ id, family, pages, look = {}, truth, totalText }: Paper, hindiFont: string): Promise<Drawn> {
  const { font = 'Helvetica', size = 11, lineGap = 24, left = 50 } = look;
  const pdf = new PDFDocument({ size: 'A4', autoFirstPage: false });
  let totalAt: Place | null = null;
  pages.forEach((lines, number) => {
    pdf.addPage().fontSize(size);
    lines.forEach((line, row) => {
      const top = 60 + row * lineGap;
      for (const [x, text] of typeof line === 'string' ? [[left, line] as [number, string]] : line) {
        write(pdf, text, x, top, font, hindiFont);
        const at = totalText ? text.lastIndexOf(totalText) : -1;
        if (at < 0) continue;
        const width = (part: string) => write(pdf, part, 0, 0, font, hindiFont, false);
        const start = x + width(text.slice(0, at));
        // The last place counts: a total is printed after the sums that lead up to it.
        totalAt = { page: number + 1, top, bottom: top + size * 1.3, left: start, right: start + width(totalText!) };
      }
    });
  });
  pdf.end();
  return { id, family, bytes: await buffer(pdf), truth, totalAt };
}

/** The same seed always gives the same numbers. */
export function dice(seed: number) {
  let state = (seed ^ 0x51f15e) >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const mixed = Math.imul(state ^ (state >>> 16), 0x45d9f3b) >>> 0;
    return ((mixed ^ (mixed >>> 13)) >>> 0) / 2 ** 32;
  };
  for (let i = 0; i < 5; i++) next();
  const upTo = (max: number) => Math.floor(next() * max);
  return { upTo, between: (low: number, high: number) => low + upTo(high - low + 1), pick: <T>(from: readonly T[]): T => from[upTo(from.length)]! };
}
export type Dice = ReturnType<typeof dice>;

export const indian = (paise: number) => `${Math.floor(paise / 100).toLocaleString('en-IN')}.${String(paise % 100).padStart(2, '0')}`;
