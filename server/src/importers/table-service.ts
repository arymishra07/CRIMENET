/** Tables that need a reader of their own (.xls, .ods, and web pages or XML named as .xls) are opened by the document service. */
import { z } from 'zod';
import { env } from '../env.js';
import { refusalOf } from '../parsers/document-service.js';
import { AppError } from '../types/app-error.js';
import { safeFetch } from '../utils/fetch.js';
import { inTurns, letOthersIn, type OpenedTable, type TableRow } from './table.js';

const headSchema = z.object({
  kind: z.enum(['xls', 'ods', 'html', 'xml']),
  sheets: z.array(z.object({ name: z.string(), hidden: z.boolean(), rows: z.number().int().nonnegative() })),
});
const rowSchema = z.tuple([z.number().int(), z.number().int(), z.array(z.string())]);

export async function openByService(bytes: Buffer): Promise<OpenedTable> {
  const unavailable = () => AppError.serviceUnavailable(503, 'The part that opens this kind of table is not running at the moment. Try again later, or save the table as .xlsx or .csv and upload that.');
  if (!env.DOCUMENT_ANALYSIS_SERVICE_URL) throw unavailable();
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)]), 'table');
  let response: Response;
  try {
    response = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/table-rows`, {
      method: 'POST', headers: { 'x-internal-service-key': env.INTERNAL_SERVICE_KEY }, body: form,
    });
  } catch {
    throw unavailable();
  }
  if (response.status === 504) throw AppError.serviceUnavailable(503, 'Reading this table took too long. Save it as .xlsx or .csv and upload that.');
  if (!response.ok) {
    const refusal = await refusalOf(response, 'Opening the table');
    throw refusal instanceof AppError ? refusal : unavailable();
  }
  const answer = await response.text();
  const end = answer.indexOf('\n');
  const { kind, sheets } = headSchema.parse(JSON.parse(answer.slice(0, end)));
  const rows: TableRow[][] = sheets.map(() => []);
  let taken = 0;
  for (let at = end + 1; at < answer.length;) {
    const next = answer.indexOf('\n', at);
    const stop = next < 0 ? answer.length : next;
    if (stop > at) {
      const [sheet, row, cells] = rowSchema.parse(JSON.parse(answer.slice(at, stop)));
      rows[sheet]!.push({ row, cells });
      if (++taken % 500 === 0) await letOthersIn();
    }
    at = stop + 1;
  }
  return { kind, notes: [], sheets, read: (sheet) => inTurns(rows[sheet] ?? []) };
}
