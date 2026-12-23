"use client";

import React, { useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ShieldAlert } from 'lucide-react';
import { StatusPill } from '@/components/sentinel/core/status-pill';
import { EmptyState } from '@/components/sentinel/core/empty-state';
import { usePersonProfile } from '../api/use-people';
import { firLabel } from '@/features/cases/lib/format';
import { IDENTITY_SOURCES, unidentified } from '../lib/identity';
import { InferredMark } from './inferred-mark';
import { PersonProtection } from './person-protection';
import type { PersonProfile } from '../api/types';
import { PersonAssets } from './person-assets';
import { RelationshipList } from './relationship-list';
import { FaceGallery } from './face-gallery';
import { MergeHistory } from './merge-history';
import { NameReadings } from './name-readings';
import { ErrorState, LoadingState } from './request-state';

export interface People360ProfileProps {
  personId: string;
  className?: string;
}

type Tab = 'cases' | 'assets' | 'relationships' | 'faces' | 'merges';

function CaseList({ cases }: { cases: PersonProfile['cases'] }) {
  // A mark is one decision for every part of the person in a case, so it is offered once for each case.
  const first = new Map(cases.map((link) => [link.caseId, link.linkId] as const).reverse());
  return (
    <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {cases.map((link) => (
        <li key={`${link.caseId}-${link.role}`} className="space-y-1 rounded-lg border border-foreground/15 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold text-primary">
              FIR {link.firNumber}/{link.firYear}
            </span>
            <StatusPill status="info" label={link.role} />
          </div>
          <p className="text-sm font-semibold text-foreground">{link.offenseType}</p>
          <p className="text-xs text-foreground/60">
            {link.policeStation} · {link.status.replaceAll('_', ' ')} · {link.classification}
          </p>
          <Link href={`/cases/${link.caseId}`} className="text-xs font-medium text-primary hover:underline">
            Open case
          </Link>
          {first.get(link.caseId) === link.linkId && (
            <div className="pt-2"><PersonProtection linkId={link.linkId} caseId={link.caseId} who={firLabel(link.firNumber, link.firYear)} hidden={false} /></div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function People360Profile({ personId, className = '' }: People360ProfileProps) {
  const { data: person, isPending, error, refetch } = usePersonProfile(personId);
  const [activeTab, setActiveTab] = useState<Tab>('cases');

  const back = (
    <Link href="/people" className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground/60 hover:text-foreground">
      <ChevronLeft className="w-4 h-4" /> Back to people
    </Link>
  );

  if (isPending || error) {
    return (
      <div className={`max-w-7xl mx-auto p-4 md:p-6 space-y-6 ${className}`}>
        {back}
        {isPending ? (
          <LoadingState label="Loading profile..." />
        ) : (error as { status?: number }).status === 404 ? (
          <EmptyState title="Person not found" description="There is no such person in the cases you can read." />
        ) : (
          <ErrorState title="Could not load this profile" message={error.message} onRetry={() => void refetch()} />
        )}
      </div>
    );
  }

  const { assets } = person;
  // The name is opened for one case: the one that hides it, where that is among those listed.
  const opens = person.cases.find((link) => link.sensitivity !== 'NONE') ?? person.cases[0];
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'cases', label: 'Cases', count: person.cases.length },
    { id: 'assets', label: 'Assets', count: assets.phones.length + assets.bankAccounts.length + assets.vehicles.length },
    { id: 'relationships', label: 'Relationships', count: person.relationships.length },
    { id: 'faces', label: 'Faces', count: person.faces.length },
    { id: 'merges', label: 'Merge history', count: person.merges.length },
  ];

  return (
    <div className={`max-w-7xl mx-auto p-4 md:p-6 space-y-6 ${className}`}>
      {back}
      <div className="space-y-4 rounded-xl border border-foreground/15 bg-background p-6">
        {person.isProtected && (
          <p className="flex items-center gap-2 rounded border border-threat/30 bg-threat/10 px-3 py-2 text-xs font-medium text-threat">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            {person.isRedacted
              ? 'Protected identity. Name, date of birth and identifiers are withheld.'
              : 'Protected identity. You opened this name. It is hidden again when you sign out.'}
          </p>
        )}
        {person.isRedacted && opens && <PersonProtection linkId={opens.linkId} caseId={opens.caseId} who="this person" hidden withMark={false} />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-2xl font-bold text-foreground">
              {person.isRedacted ? 'Name withheld' : (person.fullName ?? unidentified(person.id))}
            </h2>
            <InferredMark source={person.identitySource} />
          </div>
          <StatusPill status={person.status === 'IDENTIFIED' ? 'success' : 'warning'} label={person.status} />
        </div>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          {[
            ['Aliases', person.isRedacted ? 'Withheld' : person.aliases.join(', ') || 'None recorded'],
            ['Date of birth', person.isRedacted ? 'Withheld' : (person.dateOfBirth?.slice(0, 10) ?? 'Not recorded')],
            ['Gender', person.gender ?? 'Not recorded'],
            ['Identity source', person.identitySource ? (IDENTITY_SOURCES[person.identitySource] ?? person.identitySource) : 'Not recorded'],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-foreground/50">{label}</dt>
              <dd className="font-medium text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-foreground/50">
          Only records from cases you can read are shown.
        </p>
      </div>

      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-foreground/10 text-xs font-medium">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`whitespace-nowrap border-b-2 px-4 py-3 ${activeTab === tab.id ? 'border-primary text-primary' : 'border-transparent text-foreground/60'}`}
          >
            {tab.label} ({tab.count})
          </button>
        ))}
      </div>

      {activeTab === 'cases' && <CaseList cases={person.cases} />}
      {activeTab === 'assets' && <PersonAssets assets={assets} />}
      {activeTab === 'relationships' && <RelationshipList relationships={person.relationships} />}
      {activeTab === 'faces' && <FaceGallery faces={person.faces} withheld={person.isRedacted} />}
      {activeTab === 'merges' && (
        <div className="space-y-4">
          <MergeHistory merges={person.merges} />
          <NameReadings readings={person.nameReadings ?? []} />
        </div>
      )}
    </div>
  );
}

export default People360Profile;
