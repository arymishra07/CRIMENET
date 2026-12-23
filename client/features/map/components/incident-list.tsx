import Link from 'next/link';
import { LongTable } from '@/components/records/long-table';
import { humanise } from '@/features/cases/lib/format';
import { istDayOrTime } from '@/lib/ist';
import type { MapIncident } from '../hooks/use-map-data';
import { placeName } from '../lib/panel-cases';

/** The incidents of the map in words: for a screen reader, for a keyboard, and for a browser that cannot draw the map. */
export function IncidentList({ incidents }: { incidents: MapIncident[] }) {
  return (
    <div className="h-full overflow-y-auto">
      <LongTable label="Incidents on the map" rows={incidents} keyOf={(i) => i.id} columns={[
        { head: 'When', cell: (i) => <span className="whitespace-nowrap tabular-nums">{istDayOrTime(i.occurredAt)}</span> },
        { head: 'Case', cell: (i) => <Link href={`/cases/${i.caseId}`} className="font-medium text-primary underline-offset-4 hover:underline">Case {i.caseNumber}</Link> },
        { head: 'Offence', cell: (i) => humanise(i.offenseType) },
        { head: 'State', cell: (i) => humanise(i.status) },
        { head: 'Place', cell: (i) => <span className="tabular-nums">{placeName(i.lat, i.lng)}</span> },
      ]} />
    </div>
  );
}
