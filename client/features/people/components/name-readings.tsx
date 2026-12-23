import type { NameReading } from '../api/types';

/** What each file actually wrote, so that a link between records can be checked against it. */
export function NameReadings({ readings }: { readings: NameReading[] }) {
  if (readings.length === 0) return null;
  return (
    <section aria-label="As written in the files" className="space-y-2">
      <h3 className="text-sm font-semibold text-foreground">As written in the files</h3>
      <ul className="divide-y divide-foreground/10 rounded-xl border border-foreground/15 bg-background text-xs">
        {readings.map((reading) => (
          <li key={reading.id} className="flex flex-wrap justify-between gap-2 p-3">
            <span className="font-medium break-words">
              {reading.wording} <span className="text-foreground/60">({reading.label})</span>
            </span>
            <span className="break-all text-foreground/60">
              {reading.fileName}
              {reading.page === null ? '' : `, page ${reading.page}`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
