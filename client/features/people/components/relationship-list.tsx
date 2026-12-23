"use client";

import React from 'react';
import Link from 'next/link';
import { EmptyState } from '@/components/sentinel/core/empty-state';
import type { Relationship } from '../api/types';
import { unidentified } from '../lib/identity';
import { InferredMark } from './inferred-mark';

const KIND_LABELS: Record<Relationship['kind'], string> = {
  FAMILY: 'Family',
  ASSOCIATE: 'Associate',
  KNOWN_CRIMINAL_LINK: 'Known criminal link',
  CO_OCCURRENCE: 'Seen together',
};

export function RelationshipList({ relationships }: { relationships: Relationship[] }) {
  if (relationships.length === 0) {
    return <EmptyState title="No relationships to show" description="No relationship is recorded in records you can read." />;
  }
  return (
    <ul className="divide-y divide-foreground/10 rounded-xl border border-foreground/15 bg-background">
      {relationships.map((row) => (
        <li key={`${row.kind}-${row.id}`} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
          <div>
            <Link href={`/people/${row.person.id}`} className="font-semibold text-primary hover:underline">
              {row.person.isRedacted ? 'Name withheld' : (row.person.fullName ?? unidentified(row.person.id))}
            </Link>{' '}
            <InferredMark source={row.person.identitySource} />
            <p className="text-xs text-foreground/60">
              {KIND_LABELS[row.kind]}
              {row.occurredAt ? ` · ${row.occurredAt.slice(0, 10)}` : ''}
            </p>
          </div>
          <p className="text-xs text-foreground/60">
            {row.reliability} · rule-of-thumb score {Math.round(row.confidenceScore * 100)}%
          </p>
        </li>
      ))}
    </ul>
  );
}
