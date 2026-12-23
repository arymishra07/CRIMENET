/** Tables that leave the server as CSV. */
import { istSql } from './ist.js';

/** A quoted CSV cell that a spreadsheet will not run as a formula. A telephone number with its plus sign is none. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) && !/^\+\d{6,15}$/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The byte order mark lets a spreadsheet read names in Hindi as they are. */
export function csvTable(heads: string[], rows: Array<Array<string | number | null>>, note?: string): string {
  const lines = [heads, ...rows].map((row) => row.map((cell) => csvCell(cell === null ? '' : String(cell))).join(','));
  if (note) lines.push(csvCell(note));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const CLOCK = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** 2012-07-10 10:30:00, Indian time: sorts as text, and every spreadsheet reads it. */
export function csvTime(at: Date): string {
  const part = Object.fromEntries(CLOCK.formatToParts(at).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}:${part.second}`;
}

export const indianDay = (column: string) => `to_char(${istSql(column)}, 'YYYY-MM-DD')`;
