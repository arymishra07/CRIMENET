'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { List, Map as MapIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/features/cases/components/states';
import { useAddress } from '@/lib/hooks/use-address';
import { cn } from '@/lib/utils';
import { useMapIncidents, useMapZones, type CrimeZoneScore, type MapIncident } from '../hooks/use-map-data';
import { usePlayback } from '../hooks/use-playback';
import { panelCases, type MapSelection } from '../lib/panel-cases';
import { askedPeriod, shownPeriod } from '../lib/period';
import { IncidentList } from './incident-list';
import { MapNotes } from './map-notes';
import { MapPanel } from './map-panel';
import { TimeControls } from './time-controls';

// The drawing libraries are large and need a browser.
const MapCanvas = dynamic(() => import('./map-canvas').then((m) => ({ default: m.MapCanvas })), { ssr: false });

const NO_ZONES: CrimeZoneScore[] = [];
const NO_INCIDENTS: MapIncident[] = [];

function detectWebGL(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/** Where the incidents of the officer's cases happened. What is chosen stands in the address. */
export function MapView() {
  const { get, choose } = useAddress();
  const onlyCase = get('caseId');
  const offence = get('offence');
  const [canDraw] = useState(detectWebGL);
  const [picked, setPicked] = useState<MapSelection | 'nothing' | null>(null);

  const asked = askedPeriod(get('from'), get('to'));
  const chosen = Boolean(asked.from || asked.to);
  const found = useMapIncidents({ ...(onlyCase && { caseId: onlyCase }), ...asked });
  const zones = useMapZones(offence);
  const data = found.data;
  const all = data?.incidents ?? NO_INCIDENTS;

  const period = shownPeriod(asked, data?.span ?? null, found.dataUpdatedAt);
  const playback = usePlayback(period.from, period.to);
  const { moment } = playback;
  const offences = useMemo(() => [...new Set(all.map((incident) => incident.offenseType))].sort(), [all]);
  const drawn = useMemo(
    () => all.filter((incident) => (!offence || incident.offenseType === offence) && Date.parse(incident.occurredAt) <= moment),
    [all, offence, moment],
  );

  // The case that the officer came from is picked until something else is.
  const itsPlace = onlyCase ? all.find((incident) => incident.caseId === onlyCase) : undefined;
  const selection: MapSelection | null =
    picked === 'nothing' ? null : (picked ?? (itsPlace ? { kind: 'point', lat: itsPlace.lat, lng: itsPlace.lng } : null));

  const asList = !canDraw || get('view') === 'list';
  // A map that starts without a size cannot find its place. It is made when it is first looked at.
  const [seen, setSeen] = useState(!asList);
  const ready = data && !found.isPlaceholderData;

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {ready ? (
          <MapNotes found={data} drawn={drawn.length} onlyCase={onlyCase} chosen={chosen} period={period} onAllCases={() => { setPicked(null); choose({ caseId: null }); }} />
        ) : <p role="status" className="text-sm text-muted-foreground">{found.error ? '' : 'Reading the incidents...'}</p>}
        {canDraw && (
          <Button variant="outline" size="sm" onClick={() => { setSeen(true); choose({ view: asList ? null : 'list' }); }}>
            {asList ? <><MapIcon /> Show the map</> : <><List /> Show as a list</>}
          </Button>
        )}
      </div>
      {!canDraw && <p role="note" className="rounded-lg border border-dashed px-3 py-2 text-sm">This browser cannot draw the map: its graphics acceleration (WebGL) is off. The same incidents are listed here.</p>}
      {zones.error && !asList && (
        <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
          The cells could not be loaded: {zones.error.message}
          <Button variant="outline" size="xs" onClick={() => void zones.refetch()}>Load the cells again</Button>
        </p>
      )}

      {found.error ? <ErrorState title="The incidents could not be loaded." message={found.error.message} onRetry={() => void found.refetch()} /> : (
        <>
          {asList && data && <div className="min-h-0 flex-1">{drawn.length > 0 ? <IncidentList incidents={drawn} /> : <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">There is nothing to list.</p>}</div>}
          {canDraw && seen && (
            <div data-testid="command-map" role="region" aria-label="Map of the incidents. The same incidents are under Show as a list." className={cn('relative min-h-80 flex-1 overflow-hidden rounded-md border bg-[#0d1117]', asList && 'hidden')}>
              <MapCanvas zones={zones.data ?? NO_ZONES} incidents={drawn} onlyCase={onlyCase} panelOpen={selection !== null} onPick={setPicked} />
              {selection && <MapPanel selection={selection} cases={panelCases(selection, drawn)} period={{ from: period.from, to: moment }} onClose={() => setPicked('nothing')} />}
            </div>
          )}
          {data && (
            <TimeControls period={period} chosen={chosen} playback={playback} offence={offence} offences={offences}
              onDays={(days) => { playback.moveTo(null); choose(days); }} onOffence={(next) => choose({ offence: next })} />
          )}
        </>
      )}
    </div>
  );
}
