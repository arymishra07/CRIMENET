'use client';

import Link from 'next/link';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { humanise } from '@/features/cases/lib/format';
import { istDayOrTime, istSpan, some } from '@/lib/ist';
import type { MapIncident } from '../hooks/use-map-data';
import { placeOf, type MapSelection } from '../lib/panel-cases';
import type { Period } from '../lib/period';

/** What is recorded at a picked spot or in a picked cell. From the side, and on a phone from below. */
export function MapPanel({ selection, cases, period, onClose }: { selection: MapSelection; cases: MapIncident[]; period: Period; onClose: () => void }) {
  const cell = selection.kind === 'cell';
  return (
    <aside
      aria-label="Location details"
      className="absolute inset-x-0 bottom-0 z-20 flex h-1/2 flex-col border-t bg-background shadow-xl sm:inset-x-auto sm:top-0 sm:right-0 sm:h-full sm:w-[360px] sm:border-t-0 sm:border-l"
    >
      <div className="flex items-start gap-2 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">
            {cell ? 'Cell of the map' : cases.length === 1 ? `Incident: ${humanise(cases[0]!.offenseType).toLowerCase()}` : 'Incidents at this spot'}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{placeOf(selection)}</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close panel" onClick={onClose}><X /></Button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-sm">
        <p>{cases.length === 0 ? 'No incident of your cases is' : `${some(cases.length, 'incident')} ${cases.length === 1 ? 'is' : 'are'}`} recorded {cell ? 'in this cell' : 'here'}, {istSpan(period.from, period.to)}.</p>
        {cell && <p className="text-xs text-muted-foreground">The colour also counts the cases of other stations, and only the last 30 days. It shows what was reported, not what will happen.</p>}
        <ul className="space-y-2">
          {cases.map((incident) => (
            <li key={incident.id}>
              <Link href={`/cases/${incident.caseId}`} className="block rounded-lg border bg-card px-3 py-2.5 hover:bg-muted/50">
                <span className="font-medium">Case {incident.caseNumber}</span>
                <span className="block text-muted-foreground">{[humanise(incident.offenseType), istDayOrTime(incident.occurredAt), humanise(incident.status)].filter(Boolean).join(' · ')}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
