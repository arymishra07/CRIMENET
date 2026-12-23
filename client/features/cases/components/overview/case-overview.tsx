'use client';

import React from 'react';
import { AppError } from '@/lib/api/error';
import { useCan } from '@/lib/hooks/use-can';
import { useCaseOverview } from '../../api/case-overview';
import { ErrorState, LoadingState } from '../states';
import { CaseHeader } from './case-header';
import { CaseTeam } from './case-team';
import { EntitiesStrip } from './entities-strip';
import { CaseHealth } from './case-health';
import { LinkedCases } from './linked-cases';
import { AIBrief } from './ai-brief';
import { CaseJournal } from './case-journal';
import { CaseSnapshot } from './case-snapshot';

export interface CaseOverviewProps {
  caseId: string;
  className?: string;
}

function errorTitle(error: unknown): string {
  const status = error instanceof AppError ? error.status : 0;
  if (status === 403) return 'You do not have access to this case';
  if (status === 404) return 'Case not found';
  return 'The case could not be loaded';
}

export function CaseOverview({ caseId, className = '' }: CaseOverviewProps) {
  const { data, error, isPending, refetch } = useCaseOverview(caseId);
  const canWrite = useCan('case', 'update', caseId);

  if (isPending) return <LoadingState label="Loading case overview..." />;
  if (!data) {
    return <ErrorState title={errorTitle(error)} message={error?.message} onRetry={() => void refetch()} />;
  }

  return (
    <div className={`space-y-6 w-full pb-8 ${className}`}>
      {error && (
        <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-xs text-destructive">
          The case could not be refreshed. What is shown below was loaded earlier.
        </p>
      )}
      <CaseHeader details={data.case} sections={data.offenceSections} officers={data.officers} canWrite={canWrite} />
      <CaseSnapshot caseId={caseId} />
      <EntitiesStrip people={data.people} phones={data.phones} accounts={data.accounts} vehicles={data.vehicles} />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-6">
          <AIBrief />
          <CaseJournal caseId={caseId} journal={data.journal} canWrite={canWrite} />
        </div>
        <div className="lg:col-span-5 space-y-6">
          <CaseHealth evidence={data.evidence} pendingReviews={data.pendingReviews} />
          <CaseTeam caseId={caseId} officers={data.officers} />
          <LinkedCases linked={data.linkedCases} />
        </div>
      </div>
    </div>
  );
}

export default CaseOverview;
