/** Small helpers for tables that other parts of the server use as well. Imports open a table with open-table.ts. */
import { shapeOf } from './read-text-table.js';

export { detectEncoding } from './decode-text.js';

export const detectDelimiter = (sample: string): string => shapeOf(sample).separator ?? ',';

/**
 * What a spreadsheet cell says, as text. Excel keeps a date as a number with no time zone and
 * exceljs hands it over as UTC, so the UTC parts are the clock time the sheet shows.
 */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const [day = '', clock = ''] = value.toISOString().slice(0, 19).split('T');
    // A time typed on its own is stored against Excel's day zero.
    if (value.getUTCFullYear() < 1900) return clock;
    return clock === '00:00:00' ? day : `${day} ${clock}`;
  }
  if (typeof value !== 'object') return String(value).trim();
  const cell = value as { result?: unknown; formula?: string; sharedFormula?: string; richText?: { text: string }[]; text?: unknown; error?: string };
  if (cell.richText) return cell.richText.map((part) => part.text).join('').trim();
  if (cell.formula !== undefined || cell.sharedFormula !== undefined) return cellText(cell.result);
  if (cell.text !== undefined) return cellText(cell.text);
  return cell.error ?? '';
}
