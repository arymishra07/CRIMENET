/**
 * Draws the invented papers of the finance tests as real PDF files.
 *
 *   bun test/fixtures/finance/make-documents.ts <folder>
 *
 * `read-documents.json` beside this file is what the document service read from them, see
 * docs/implementation/M11.md. No expected result of a comparison is kept here.
 */
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';

/** A line of a page: one text, or cells that start at the given distance from the left edge. */
export type Line = string | Array<[x: number, text: string]>;

const HEAD: Line[] = [
  'Issued by: Delta Paper Works', 'Supplier GSTIN: 27ABCDE1234F1Z5', [[50, 'Invoice No: R17'], [300, 'Revision: 2']],
  [[50, 'Invoice date: 01/12/2026'], [300, 'Currency: INR']],
];

export const DOCUMENTS: Record<string, Line[][]> = {
  'invoice-r17': [
    ['TAX INVOICE', ...HEAD, 'Bill to: Example Office Stores', [[50, 'Item'], [250, 'Quantity'], [330, 'Rate'], [430, 'Total']],
      [[50, 'Printing paper, A4'], [250, '340'], [330, '211.86'], [430, '72,033.90']], 'Page 1 of 2'],
    [[[50, 'Taxable value'], [430, '72,033.90']], [[50, 'GST at 18 %'], [430, '12,966.10']],
      [[50, 'Grand total (including GST)'], [430, 'INR 85,000.00']], 'Rounding: none', 'Page 2 of 2'],
  ],
  'supplier-reply-r17': [
    ['SUPPLIER CONFIRMATION', 'Reply to your letter about the invoice named below.', ...HEAD, 'Confirmed total (including GST): INR 25,000.00',
      'Rounding: none', 'Page 1 of 1'],
  ],
  'supplier-reply-r17-reference-only': [
    ['SUPPLIER CONFIRMATION', ...HEAD, 'We confirm that an invoice with this number was issued by us.', 'Page 1 of 1'],
  ],
  'payment-r17': [
    ['PAYMENT ADVICE', 'Paid to: Delta Paper Works', 'Against invoice: R17', 'Payment date: 05/12/2026', 'Amount paid: Rs. 25,000/-', 'Page 1 of 1'],
  ],
  // Another supplier, another way of setting the page and writing the sums.
  'invoice-kt-204': [
    ['Invoice', [[50, 'Seller:'], [180, 'Kaveri Tools & Spares']], [[50, 'Invoice Number'], [180, 'KT/204-26']], [[50, 'Rev.'], [180, '0']],
      [[50, 'Dated'], [180, '14-11-2026']], [[50, 'Total before tax'], [400, 'Rs. 1,05,000.00']], [[50, 'Total incl. GST'], [400, 'Rs. 1,23,900.00']]],
  ],
  'supplier-reply-kt-204': [
    [[[50, 'Document type:'], [180, 'Supplier reply']], [[50, 'Supplier name:'], [180, 'KAVERI TOOLS & SPARES']],
      [[50, 'Bill No.'], [180, 'KT/204-26 (Rev. 0)']], [[50, 'Total amount'], [180, 'INR 123,900.00']], [[50, 'Tax basis:'], [180, 'GST included']]],
  ],
};

export interface Look { font?: string; size?: number; lineGap?: number; left?: number }

export function drawPages(pages: Line[][], { font = 'Helvetica', size = 11, lineGap = 24, left = 50 }: Look = {}): PDFKit.PDFDocument {
  const pdf = new PDFDocument({ size: 'A4', autoFirstPage: false });
  for (const lines of pages) {
    pdf.addPage().font(font).fontSize(size);
    lines.forEach((line, i) => {
      for (const [x, text] of typeof line === 'string' ? [[left, line] as [number, string]] : line) pdf.text(text, x, 60 + i * lineGap, { lineBreak: false });
    });
  }
  pdf.end();
  return pdf;
}

export const draw = (name: string): PDFKit.PDFDocument => drawPages(DOCUMENTS[name]!);

if (import.meta.main) {
  const folder = process.argv[2]!;
  for (const name of Object.keys(DOCUMENTS)) draw(name).pipe(createWriteStream(join(folder, `${name}.pdf`)));
}
