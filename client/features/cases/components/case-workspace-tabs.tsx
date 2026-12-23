'use client';

import { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCan } from '@/lib/hooks/use-can';
import { EvidenceTab } from './tabs/evidence-tab';
import { PeopleTab } from './tabs/people-tab';
import { GraphTab } from './tabs/graph-tab';
import { ReviewTab } from './tabs/review-tab';
import { FacesTab } from './tabs/faces-tab';
import { CaseOverview } from './overview/case-overview';
import { CaseStanding } from './case-standing';
import { useCaseOverview } from '../api/case-overview';
import { UnifiedTimeline } from '@/features/timeline/components/unified-timeline';

/** A tab with how much is behind it. Nothing is said about a number that is not known. */
function CaseTab({ value, children, count }: { value: string; children: string; count?: number | null }) {
  return (
    <TabsTrigger
      value={value}
      className="h-full flex-none rounded-none border-0 px-0.5 text-[15px] data-active:text-foreground group-data-horizontal/tabs:after:bottom-[-1px] group-data-[variant=line]/tabs-list:data-active:after:bg-primary"
    >
      {children}
      {count ? <span className="text-[13px] font-normal tabular-nums text-muted-foreground">{count}</span> : null}
    </TabsTrigger>
  );
}

export function CaseWorkspaceTabs({ caseId }: { caseId: string }) {
  const canReadEvidence = useCan('evidence', 'read', caseId);
  const canReadPeople = useCan('person', 'read', caseId);
  const canReadGraph = useCan('graph', 'read', caseId);
  const canReadEntityResolution = useCan('entityResolution', 'read', caseId);
  const canDecideFaces = useCan('face', 'decide', caseId);
  const [tab, setTab] = useState('overview');
  const { data } = useCaseOverview(caseId);

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(String(value))} className="flex w-full flex-col gap-0">
      {data && <CaseStanding overview={data} onOpen={setTab} />}
      <TabsList variant="line" className="h-11 w-full shrink-0 justify-start gap-6 overflow-x-auto overflow-y-hidden rounded-none border-b p-0 group-data-horizontal/tabs:h-11">
        <CaseTab value="overview">Overview</CaseTab>
        <CaseTab value="timeline">Timeline</CaseTab>
        {canReadEvidence && <CaseTab value="evidence" count={data?.evidence?.total}>Evidence</CaseTab>}
        {canReadPeople && <CaseTab value="people" count={data?.people?.total}>People</CaseTab>}
        {canReadGraph && <CaseTab value="graph">Link chart</CaseTab>}
        {canDecideFaces && <CaseTab value="faces">Faces</CaseTab>}
        {canReadEntityResolution && <CaseTab value="review" count={data?.pendingReviews}>Review</CaseTab>}
      </TabsList>
      
      <div className="pt-6">
        <TabsContent value="overview" className="m-0">
          <CaseOverview caseId={caseId} />
        </TabsContent>

        <TabsContent value="timeline" className="m-0">
          <UnifiedTimeline caseId={caseId} />
        </TabsContent>

        {canReadEvidence && (
          <TabsContent value="evidence" className="m-0">
            <EvidenceTab caseId={caseId} />
          </TabsContent>
        )}

        {canReadPeople && (
          <TabsContent value="people" className="m-0">
             <PeopleTab caseId={caseId} />
          </TabsContent>
        )}

        {canReadGraph && (
          <TabsContent value="graph" className="m-0">
             <GraphTab caseId={caseId} />
          </TabsContent>
        )}
        
        {canDecideFaces && (
          <TabsContent value="faces" className="m-0">
            <FacesTab caseId={caseId} />
          </TabsContent>
        )}

        {canReadEntityResolution && (
          <TabsContent value="review" className="m-0">
            <ReviewTab caseId={caseId} />
          </TabsContent>
        )}
      </div>
    </Tabs>
  );
}
