'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRight, Network, Star } from 'lucide-react';
import { analyse } from '@/features/link-chart/analysis';
import { useChart } from '@/features/link-chart/api/use-chart';
import { KIND_COLOUR, groupColour } from '@/features/link-chart/look';
import { compactRupees } from '@/features/link-chart/model';

const TILES = [
  { key: 'people', label: 'People', colour: KIND_COLOUR.person },
  { key: 'phones', label: 'Phones', colour: KIND_COLOUR.phone },
  { key: 'accounts', label: 'Accounts', colour: KIND_COLOUR.account },
  { key: 'calls', label: 'Calls', colour: null },
] as const;

/** The dot is the colour the same thing has on the link chart. A figure that is no mark there has none. */
function Figure({ value, label, colour }: { value: string | number; label: string; colour: string | null }) {
  return (
    <div className="bg-card px-5 py-3.5">
      <dd className="text-[26px] font-semibold leading-8 tabular-nums">{value}</dd>
      <dt className="flex items-center gap-1.5 text-[13px] leading-[18px] text-muted-foreground">
        {colour && <span aria-hidden="true" className="size-2 rounded-full" style={{ background: colour }} />}
        {label}
      </dt>
    </div>
  );
}

/** What the records add up to, worked out from the same chart the officer can open. */
export function CaseSnapshot({ caseId }: { caseId: string }) {
  const { data } = useChart(caseId);
  const insight = useMemo(() => (data ? analyse(data.nodes, data.links, data.newContacts) : null), [data]);

  // Nothing is shown until there is something to say: the overview must not wait on, or break because of, this card.
  if (!data || !insight || insight.ranked.length === 0) return null;

  const { stats } = insight;
  const byId = new Map(data.nodes.map((node) => [node.id, node]));
  const central = insight.people.slice(0, 3);
  const flags = insight.flags.slice(0, 3);

  return (
    <section aria-labelledby="snapshot-title" className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3">
        <h2 id="snapshot-title" className="flex items-center gap-2 text-lg font-semibold leading-[26px]">
          <Network className="size-[18px] text-primary" aria-hidden /> Case at a glance
        </h2>
        <Link href={`/cases/${caseId}/graph`} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
          Open the link chart <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>

      <dl className="grid grid-cols-2 gap-px bg-border sm:grid-cols-3 lg:grid-cols-6">
        {TILES.map(({ key, label, colour }) => <Figure key={key} value={stats[key]} label={label} colour={colour} />)}
        <Figure value={stats.groups} label="Groups found" colour={null} />
        <Figure value={stats.moved > 0 ? compactRupees.format(stats.moved) : '0'} label="Money moved" colour={null} />
      </dl>

      {(central.length > 0 || flags.length > 0) && (
        <div className="grid gap-6 px-5 py-4 md:grid-cols-2">
          {central.length > 0 && (
            <div>
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <Star className="h-3.5 w-3.5" aria-hidden /> Most central people
              </h3>
              <ol className="space-y-2">
                {central.map(({ id, links }, position) => {
                  const m = insight.metrics.get(id)!;
                  return (
                    <li key={id} className="flex items-center gap-3 text-sm">
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                        style={{ background: groupColour(m.group ?? position) }}
                      >
                        {position + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium">{byId.get(id)?.label}</span>
                      <span className="text-xs text-muted-foreground">{links} links</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
          {flags.length > 0 && (
            <div>
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> Worth a look
              </h3>
              <ul className="space-y-2">
                {flags.map((flag) => (
                  <li key={`${flag.kind}-${flag.nodeId}-${flag.title}`} className="text-sm">
                    <span className="font-medium">{flag.title}</span>
                    <span className="block text-xs text-muted-foreground">{flag.detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
