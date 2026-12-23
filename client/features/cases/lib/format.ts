/** Stored times are UTC and shown in IST. A missing or unreadable value is said to be so. */
export function formatIST(value: string | null | undefined): string {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)} IST`;
}

/** `UNDER_INVESTIGATION` -> `Under investigation`. */
export function humanise(value: string): string {
  const text = value.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** `IT_66C` -> `IT Act 66C`, `BNS_318` -> `BNS 318`, and `303` of the BNS -> `BNS 303`. */
export function sectionName(code: string, act?: string | null): string {
  if (act && act !== 'SPECIAL' && /^\d/.test(code)) return `${act} ${code}`;
  return code.replace(/^IT_/, 'IT Act ').replace(/_/g, ' ');
}

/** How many people of a case are protected, for its pages. */
export function protectedWords(count: number): string {
  if (count === 0) return 'Nobody in this case is protected.';
  return count === 1 ? '1 person in this case is protected.' : `${count} people in this case are protected.`;
}

/** A stored FIR number may already carry the year; do not print it twice. */
export function firLabel(firNumber: string, firYear?: number | null): string {
  if (!firYear || firNumber.includes(String(firYear))) return `FIR ${firNumber}`;
  return `FIR ${firNumber}/${firYear}`;
}
