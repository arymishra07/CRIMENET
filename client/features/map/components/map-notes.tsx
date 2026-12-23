import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { count, istSpan, some } from '@/lib/ist';
import type { MapIncidents } from '../hooks/use-map-data';
import type { Period } from '../lib/period';

/** In words what the map shows, and above all what it does not show. */
export function MapNotes({ found, drawn, onlyCase, chosen, period, onAllCases }: {
  found: MapIncidents;
  /** How many are drawn after the offence and the slider. */
  drawn: number;
  onlyCase: string;
  /** Days were chosen. */
  chosen: boolean;
  period: Period;
  onAllCases: () => void;
}) {
  const { incidents, total, withoutPlace } = found;
  const days = istSpan(period.from, period.to);
  const sentences: string[] = [];
  if (onlyCase) {
    if (incidents[0]) sentences.push(`Only case ${incidents[0].caseNumber} is shown.`);
    else if (withoutPlace > 0) sentences.push('No place is recorded for this case, so it cannot be shown on the map.');
    else sentences.push(chosen ? `This case has no incident between ${days.replace(' to ', ' and ')}.` : 'This case is not among those you may open.');
  } else {
    if (total > 0) sentences.push(drawn === incidents.length ? `${some(drawn, 'incident')}, ${days}.` : `${count(drawn)} of ${some(incidents.length, 'incident')} drawn, by the offence and the time chosen below.`);
    else sentences.push(chosen ? `No incident between ${days.replace(' to ', ' and ')}.` : 'None of your cases has a place yet, so there is nothing to draw.');
    if (total > incidents.length) sentences.push(`Only the newest ${count(incidents.length)} of ${count(total)} are here. Choose fewer days to see the others.`);
    if (withoutPlace > 0) sentences.push(`${some(withoutPlace, 'case has', 'cases have')} no place and ${withoutPlace === 1 ? 'is' : 'are'} not shown.`);
  }
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span>{sentences.join(' ')}</span>
      {onlyCase && (
        <>
          <Link href={`/cases/${onlyCase}`} className="font-medium text-primary underline-offset-4 hover:underline">Back to the case</Link>
          <Button variant="link" size="xs" className="h-auto px-0 text-sm" onClick={onAllCases}>Show all cases</Button>
        </>
      )}
    </p>
  );
}
