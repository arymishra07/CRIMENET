import type { CheckClash, CheckPlace } from '../../api/file-checks';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
export const madeBy = ({ at, rule }: { at: string | null; rule: { id: string; version: string } | null }) =>
  [rule && `Rule ${rule.id}, version ${rule.version}`, at && when.format(new Date(at))].filter(Boolean).join('. ');

/** The way to a place, or null where there is none from here. */
export type WayTo = (place: CheckPlace) => { label: string; go: () => void } | null;

export function PlaceButton({ way }: { way: ReturnType<WayTo> }) {
  return way && <button type="button" className="text-left text-xs text-primary underline" onClick={way.go}>{way.label}</button>;
}

/** Points on which two checks do not agree: both answers side by side, and neither is called the right one. */
export function Clashes({ clashes, wayTo }: { clashes: CheckClash[]; wayTo: WayTo }) {
  if (clashes.length === 0) return null;
  return (
    <ul className="space-y-2" aria-label="Checks that do not agree">
      {clashes.map(({ key, question, of, sides, why, state, answer }) => (
        <li key={key} aria-label={question} className={`space-y-2 rounded-md border p-3 text-sm ${state === 'OPEN' ? 'border-attention' : ''}`}>
          <p className="font-medium">{question}</p>
          {of && <p className="text-muted-foreground">{of}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            {sides.map((side, index) => (
              <div key={index} className="min-w-0 space-y-1 border-l-2 pl-3">
                <p className="text-xs text-muted-foreground">{side.check}</p>
                <p>{side.text}</p>
                {side.read && <p className="break-words font-mono text-xs">{side.read}</p>}
                <p className="break-all text-xs text-muted-foreground">{side.place.fileName}{side.place.page && `, page ${side.place.page}`}</p>
                <PlaceButton way={wayTo(side.place)} />
                {madeBy(side) && <p className="text-xs text-muted-foreground">{madeBy(side)}</p>}
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{why}</p>
          {answer
            ? <p>Decided by {answer.by}, {when.format(new Date(answer.at))}, with both answers in view: {answer.reason}</p>
            : <p>No officer has decided on this yet.</p>}
        </li>
      ))}
    </ul>
  );
}
