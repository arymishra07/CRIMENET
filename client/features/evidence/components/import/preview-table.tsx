import type { ImportPreview } from '../../api/import';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

function text(value: unknown): string {
  return value === null || value === undefined || value === '' ? '—' : String(value);
}

function time(value: unknown): string {
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? '—' : when.format(date);
}

const COLUMNS = {
  CDR: [
    ['Time (IST)', (r: Record<string, unknown>) => time(r.occurredAtUtc)],
    ['Calling', (r: Record<string, unknown>) => text(r.aParty)],
    ['Called', (r: Record<string, unknown>) => text(r.bParty)],
    ['Type', (r: Record<string, unknown>) => text(r.callType)],
    ['Seconds', (r: Record<string, unknown>) => text(r.durationSeconds)],
  ],
  BANK_STATEMENT: [
    ['Date (IST)', (r: Record<string, unknown>) => time(r.occurredAtUtc)],
    ['Direction', (r: Record<string, unknown>) => text(r.direction)],
    ['Amount', (r: Record<string, unknown>) => text(r.amount)],
    ['Balance', (r: Record<string, unknown>) => text(r.balanceAfter)],
    ['Narration', (r: Record<string, unknown>) => text(r.narration)],
  ],
} as const;

/** How the first rows will be read, so a wrong column is seen before anything is saved. */
export function PreviewTable({ preview }: { preview: ImportPreview }) {
  const columns = COLUMNS[preview.fileType];
  const rows = preview.stats.previewRows.slice(0, 5);
  if (rows.length === 0) return null;
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <caption className="sr-only">First rows as they will be imported</caption>
        <thead className="bg-muted/40 text-left">
          <tr>
            {columns.map(([name]) => (
              <th key={name} scope="col" className="px-3 py-2 font-medium">{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t">
              {columns.map(([name, read]) => (
                <td key={name} className="px-3 py-2 whitespace-nowrap">{read(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
