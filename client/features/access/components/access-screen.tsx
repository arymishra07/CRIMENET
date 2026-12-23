'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { PageFrame } from '@/components/app-shell/page-frame';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCan } from '@/lib/hooks/use-can';
import {
  decideFile,
  decideGraphChange,
  endGrant,
  fetchEmergencyRecords,
  fetchGrants,
  fetchGraphChanges,
  fetchRequests,
  recordVerdict,
  withdrawRequest,
} from '../api/access';
import { EmergencyRecords } from './emergency-records';
import { FindFile } from './find-file';
import { GraphChanges } from './graph-changes';
import { MyGrants } from './my-grants';
import { MyRequests } from './my-requests';
import { ToDecide } from './to-decide';

export function AccessScreen() {
  const client = useQueryClient();
  const [notice, setNotice] = useState<{ failed: boolean; text: string } | null>(null);
  const mayReadEmergencies = useCan('auditLog', 'read');
  const mayDecide = useCan('accessRequest', 'write');
  const mayApproveChanges = useCan('graph', 'approveWrite');
  const maySearchElsewhere = useCan('crossCaseSearch', 'read');

  const inbox = useQuery({ queryKey: ['access', 'inbox'], queryFn: () => fetchRequests('inbox') });
  const mine = useQuery({ queryKey: ['access', 'mine'], queryFn: () => fetchRequests('mine') });
  const grants = useQuery({ queryKey: ['access', 'grants'], queryFn: fetchGrants });
  const emergencies = useQuery({
    queryKey: ['access', 'emergencies'],
    queryFn: fetchEmergencyRecords,
    enabled: mayReadEmergencies,
  });

  const changes = useQuery({
    queryKey: ['access', 'graph-changes'],
    queryFn: fetchGraphChanges,
    enabled: mayApproveChanges,
  });

  // Every change is shown only after the server accepts it, and the lists are read again.
  const change = useMutation({
    mutationFn: async (run: () => Promise<string>) => run(),
    onMutate: () => setNotice(null),
    onSuccess: (text) => setNotice({ failed: false, text }),
    onError: (error: Error) => setNotice({ failed: true, text: error.message }),
    onSettled: () => client.invalidateQueries({ queryKey: ['access'] }),
  });
  const busy = change.isPending;
  const count = (rows?: unknown[]) => (rows && rows.length > 0 ? ` (${rows.length})` : '');

  return (
    <PageFrame
      title="Access requests"
      description="Who may open files that belong to another case. Every request and decision is written to the audit log."
      icon={KeyRound}
    >
      {notice && (
        <p
          role={notice.failed ? 'alert' : 'status'}
          className={`border-l-2 pl-3 text-sm ${notice.failed ? 'border-threat' : 'border-verified'}`}
        >
          {notice.text}
        </p>
      )}

      <Tabs defaultValue="decide" className="gap-4">
        <TabsList variant="line" className="max-w-full justify-start overflow-x-auto overflow-y-hidden">
          <TabsTrigger value="decide">To decide{count(inbox.data)}</TabsTrigger>
          {mayApproveChanges && <TabsTrigger value="changes">Graph changes{count(changes.data)}</TabsTrigger>}
          <TabsTrigger value="mine">My requests{count(mine.data)}</TabsTrigger>
          {maySearchElsewhere && mayDecide && <TabsTrigger value="find">Find a file</TabsTrigger>}
          <TabsTrigger value="grants">Open to me{count(grants.data)}</TabsTrigger>
          {mayReadEmergencies && <TabsTrigger value="emergencies">Emergency access</TabsTrigger>}
        </TabsList>

        <TabsContent value="decide">
          <ToDecide
            query={inbox}
            busy={busy}
            onDecide={(requestId, itemId, decision, reason) =>
              change.mutate(async () => {
                const outcome = await decideFile(requestId, itemId, decision, reason);
                if (outcome.awaitingSecondApproval) {
                  return 'Your approval is recorded. A second person has to approve before the file opens.';
                }
                if (decision === 'INFO_REQUESTED') return 'Question sent.';
                return decision === 'DENIED' ? 'File refused.' : 'File approved.';
              })
            }
          />
        </TabsContent>
        {mayApproveChanges && (
          <TabsContent value="changes">
            <GraphChanges
              query={changes}
              busy={busy}
              onDecide={(threadId, decision) => change.mutate(() => decideGraphChange(threadId, decision))}
            />
          </TabsContent>
        )}
        <TabsContent value="mine">
          <MyRequests
            query={mine}
            busy={busy}
            onWithdraw={(id) => change.mutate(async () => (await withdrawRequest(id), 'Request withdrawn.'))}
          />
        </TabsContent>
        {maySearchElsewhere && mayDecide && (
          <TabsContent value="find">
            <FindFile />
          </TabsContent>
        )}
        <TabsContent value="grants">
          <MyGrants
            query={grants}
            busy={busy}
            onEnd={(id) => change.mutate(async () => (await endGrant(id), 'Your access to that file has ended.'))}
          />
        </TabsContent>
        {mayReadEmergencies && (
          <TabsContent value="emergencies">
            <EmergencyRecords
              query={emergencies}
              busy={busy}
              onReview={
                mayDecide
                  ? (id, verdict, reason) =>
                      change.mutate(async () => (await recordVerdict(id, verdict, reason), 'Verdict recorded.'))
                  : undefined
              }
            />
          </TabsContent>
        )}
      </Tabs>
    </PageFrame>
  );
}
