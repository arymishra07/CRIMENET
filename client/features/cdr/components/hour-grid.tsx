import { count, some } from '@/lib/ist';
import type { HourCell } from '../api/use-cdr';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** A week by the hour. The figure stands in each field, so the shade is only a help. */
export function HourGrid({ cells }: { cells: HourCell[] }) {
  const records = new Map(cells.map((c) => [`${c.weekday}-${c.hour}`, c.count]));
  const most = cells.reduce((max, c) => Math.max(max, c.count), 1);
  return (
    <div className="overflow-x-auto rounded-lg border bg-card p-3">
      <table className="border-separate border-spacing-0.5 text-xs tabular-nums">
        <caption className="sr-only">Calls made and messages sent, by day of the week and hour in Indian time</caption>
        <thead>
          <tr>
            <th scope="col" className="sr-only">Day</th>
            {HOURS.map((hour) => <th key={hour} scope="col" className="w-7 font-normal text-muted-foreground">{hour}</th>)}
          </tr>
        </thead>
        <tbody>
          {DAYS.map((day, weekday) => (
            <tr key={day}>
              <th scope="row" className="pr-2 text-right font-normal">{day}</th>
              {HOURS.map((hour) => {
                const here = records.get(`${weekday}-${hour}`) ?? 0;
                const strong = here / most > 0.55;
                return (
                  <td key={hour} title={`${day} ${hour}:00 to ${hour + 1}:00: ${some(here, 'record')}`}
                    className={`h-7 min-w-7 rounded-sm border px-0.5 text-center ${strong ? 'text-primary-foreground' : ''}`}
                    style={here ? { background: `color-mix(in srgb, var(--color-primary) ${strong ? 100 : 12 + Math.round((60 * here) / most)}%, transparent)` } : undefined}>
                    {here ? count(here) : ''}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
