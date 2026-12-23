'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { LongTable } from '@/components/records/long-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { count, some } from '@/lib/ist';
import type { NumberRow, Page } from '../api/use-cdr';

/** Only the digits count, so that +91 98000 00001 is found as 9800000001. */
const digits = (text: string) => text.replace(/\D/g, '');

export function LeftOut({ hidden = 0 }: { hidden?: number }) {
  if (hidden === 0) return null;
  return <p role="note" className="text-sm text-muted-foreground">{hidden === 1 ? '1 number belongs to a protected person and is' : `${count(hidden)} numbers belong to protected people and are`} not listed.</p>;
}

/** Every number of the case, the most active first, with a search: a tower list can bring thousands. */
export function NumbersTable({ numbers, chosen, onChoose }: { numbers: Page<NumberRow>; chosen: string; onChoose: (number: string) => void }) {
  const [words, setWords] = useState('');
  const wanted = digits(words);
  const all = [...numbers.rows].sort((a, b) => b.callCount - a.callCount);
  const found = wanted ? all.filter((row) => digits(row.number).includes(wanted)) : all;

  return (
    <section aria-label="Numbers in this case" className="space-y-2.5">
      <h2 className="text-sm font-semibold">{some(numbers.rows.length, 'number')} in these files</h2>
      <label className="relative block">
        <span className="sr-only">Find a number</span>
        <Search aria-hidden="true" className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" inputMode="tel" value={words} onChange={(event) => setWords(event.target.value)} placeholder="Find a number" className="pl-8" />
      </label>
      {numbers.truncated && <p role="note" className="text-sm">Only the {count(numbers.rows.length)} most active numbers are here; this case has more. A number that is not in this list can be looked for under All calls and messages.</p>}
      <LeftOut hidden={numbers.hidden} />
      {found.length === 0 ? (
        <p className="text-sm text-muted-foreground">No number in this case contains {words.trim()}.</p>
      ) : (
        <div className="max-h-80 overflow-y-auto lg:max-h-[38rem]">
          <LongTable key={wanted} label="Numbers" rows={found} keyOf={(row) => row.number} chosen={(row) => row.number === chosen}
            columns={[
              { head: 'Number', cell: (row) => (
                <Button variant="link" size="xs" aria-pressed={row.number === chosen} className="h-auto px-0 font-mono text-[13px]" onClick={() => onChoose(row.number)}>{row.number}</Button>
              ) },
              { head: 'Calls', figure: true, cell: (row) => count(row.callCount - (row.smsCount ?? 0)) },
              { head: 'Messages', figure: true, cell: (row) => count(row.smsCount ?? 0) },
            ]} />
        </div>
      )}
    </section>
  );
}
