const moment = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export const at = (iso: string) => moment.format(new Date(iso));

/** "ACTIVE_INVESTIGATION" is how it is stored, not how it is said. */
export function inWords(value: string): string {
  const lower = value.toLowerCase().replaceAll('_', ' ');
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export const caseName = (ref: { firNumber: string; firYear: number }) => `FIR ${ref.firNumber}/${ref.firYear}`;

/** How long is left, or how late it is. */
export function dueIn(iso: string, now: number): { late: boolean; text: string } {
  const minutes = Math.round((new Date(iso).getTime() - now) / 60_000);
  const size = Math.abs(minutes);
  const span =
    size < 60 ? `${size} min` : size < 48 * 60 ? `${Math.round(size / 60)} h` : `${Math.round(size / 1440)} days`;
  return minutes < 0 ? { late: true, text: `Overdue by ${span}` } : { late: false, text: `Due in ${span}` };
}
