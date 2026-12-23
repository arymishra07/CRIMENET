/** A `datetime-local` value is typed as Indian time; the server stores UTC. */
export function istToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(`${value}${value.length === 16 ? ':00' : ''}+05:30`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function currentISTYear(now = new Date()): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric' }).format(now);
}
