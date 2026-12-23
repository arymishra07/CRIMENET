'use client';

import React from 'react';
import Link from 'next/link';
import { Building2, Link2 } from 'lucide-react';
import { ClassificationBadge } from '@/components/sentinel/core/classification-badge';
import type { LinkedCase, Listed } from '../../api/case-overview';
import { firLabel, humanise } from '../../lib/format';
import { Note, Panel } from '../states';

export interface LinkedCasesProps {
  linked: Listed<LinkedCase> | null;
}

export function LinkedCases({ linked }: LinkedCasesProps) {
  return (
    <Panel title="Linked cases" icon={<Link2 className="w-4 h-4 text-primary" />}>
      {linked === null ? (
        <Note>Your role cannot see linked cases.</Note>
      ) : linked.items.length === 0 ? (
        <Note>No case you can open shares a recorded person with this one.</Note>
      ) : (
        <ul className="space-y-2">
          {linked.items.map((other) => (
            <li key={other.id} className="p-3.5 rounded-lg border border-border/60 bg-muted/20 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/cases/${other.id}`} className="font-mono font-bold text-sm text-primary hover:underline">
                  {firLabel(other.firNumber, other.firYear)}
                </Link>
                <ClassificationBadge level={other.classification} />
                <span className="text-muted-foreground">{humanise(other.status)}</span>
              </div>
              <p className="flex items-center gap-1.5 text-muted-foreground">
                <Building2 className="w-3.5 h-3.5" />
                {other.policeStation?.name ?? 'Station not recorded'} - {other.offenseType}
              </p>
              <p className="text-foreground">
                Shared:{' '}
                {other.sharedPeople
                  .map((p) => (p.protected ? 'a protected person' : (p.name ?? 'a person with no name recorded')))
                  .join(', ')}
              </p>
            </li>
          ))}
        </ul>
      )}
      {linked && linked.total > linked.items.length && (
        <Note>
          Showing {linked.items.length} of {linked.total}.
        </Note>
      )}
      <Note>Matches held by cases you cannot open are not available on this screen.</Note>
    </Panel>
  );
}
