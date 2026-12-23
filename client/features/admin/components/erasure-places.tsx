'use client';

import { useState } from 'react';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { ErasurePlace } from '../api/erasure';
import { isEmpty, progressWords } from '../lib/erasure-words';

/** Every place in the order an erasure would need, with the progress of the newest rehearsal. */
export function ErasurePlaces({ places }: { places: ErasurePlace[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? places : places.filter((place) => !isEmpty(place));
  const run = places.filter(({ progress }) => progress && progress.state !== 'STAYS' && progress.state !== 'BY_HAND' && progress.state !== 'CHECKED_BY_HAND');
  const done = run.filter(({ progress }) => progress?.state === 'VERIFIED');

  return (
    <div className="space-y-2">
      {run.length > 0 && <p role="status" className="text-sm">{done.length} of {run.length} places simulated and read a second time.</p>}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={all} onChange={() => setAll(!all)} />
        Show the {places.filter(isEmpty).length} places where nothing was found
      </label>
      <Table>
        <TableCaption className="sr-only">What an erasure would touch</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Place, in the order needed</TableHead>
            <TableHead className="text-right">Would be removed</TableHead>
            <TableHead className="text-right">Shared, stays</TableHead>
            <TableHead className="text-right">Stays</TableHead>
            <TableHead>Rehearsal</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((place) => (
            <TableRow key={place.place}>
              <TableCell className="min-w-64 whitespace-normal">
                {place.what}
                {place.note && <span className="block text-xs text-muted-foreground">{place.note}</span>}
                {place.blockedBy.length > 0 && (
                  <span className="block text-xs text-muted-foreground">Blocked today: the database refuses to delete from {place.blockedBy.join(', ')}.</span>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {place.goes}
                {place.plan === 'CLEAR' && place.goes > 0 && <span className="block text-xs text-muted-foreground">emptied, row stays</span>}
              </TableCell>
              <TableCell className="text-right tabular-nums">{place.shared}</TableCell>
              <TableCell className="text-right tabular-nums">{place.stays ?? 'Not known'}</TableCell>
              <TableCell className="whitespace-normal">{progressWords(place.progress)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
