'use client';

import { use } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Button, buttonVariants } from "@/components/ui/button";
import { ExportDialog } from '@/components/cases/export-dialog';
import { IndianRupee, Map, PhoneCall, Share2, BotMessageSquare } from 'lucide-react';
import { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { AgentChatPanel } from '@/features/agent-chat/components/agent-chat-panel';
import { useCan } from '@/lib/hooks/use-can';
import { apiClient } from '@/lib/api/client';
import { AppError } from '@/lib/api/error';
import { CaseHeading } from '@/features/cases/components/case-heading';
import { ErrorState } from '@/features/cases/components/states';
import { CaseWorkspaceTabs } from '@/features/cases/components/case-workspace-tabs';

export default function CaseDetailPage({ params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = use(params);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['cases', 'detail', caseId],
    queryFn: async () => {
      const res = await apiClient.GET('/api/cases/{caseId}', { params: { path: { caseId } } }) as any;
      if (res.error) throw new AppError(res.error.message || 'The case could not be loaded.', res.response?.status ?? 500);
      return res.data;
    },
    retry: (count, err) => !(err instanceof AppError && err.status < 500) && count < 2,
  });

  const c = (data as any)?.data;

  // The permission the server asks for; only a supervisor and a station head hold it.
  const canExport = useCan('case', 'export', caseId);
  // A forensic expert has none of these; a button that ends in a refusal is not shown.
  const canReadCalls = useCan('cdr', 'read', caseId);
  const canReadMoney = useCan('money', 'read', caseId);
  const canSeeMap = useCan('map', 'read');

  if (isLoading) return <div className="p-8">Loading case details...</div>;
  if (!c) {
    // Only a 404 means the case does not exist; every other failure is reported as a failure.
    if (error instanceof AppError && error.status === 404) return <div className="p-8 text-destructive">Case not found.</div>;
    return (
      <div className="p-8">
        <ErrorState title="The case could not be loaded" message={error?.message} onRetry={() => void refetch()} />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 md:p-2">
      <CaseHeading id={caseId} firNumber={c.firNumber} firYear={c.firYear} status={c.status} classification={c.classification} legalHold={c.legalHold}>
        <Sheet>
          <SheetTrigger render={<Button className="gap-2" />}>
            <BotMessageSquare className="w-4 h-4" /> Ask about this case
          </SheetTrigger>
          <SheetContent side="right" className="w-full sm:max-w-xl p-0 flex flex-col">
            <SheetHeader className="sr-only">
              <SheetTitle>Ask about this case</SheetTitle>
            </SheetHeader>
            <AgentChatPanel caseId={caseId} />
          </SheetContent>
        </Sheet>
        <Link href={`/cases/${caseId}/graph`} className={buttonVariants({ variant: "outline" })}><Share2 aria-hidden="true" /> Link chart</Link>
        {canReadCalls && <Link href={`/cdr?caseId=${caseId}`} className={buttonVariants({ variant: "outline" })}><PhoneCall aria-hidden="true" /> Phone records</Link>}
        {canReadMoney && <Link href={`/money?caseId=${caseId}`} className={buttonVariants({ variant: "outline" })}><IndianRupee aria-hidden="true" /> Money trail</Link>}
        {canSeeMap && <Link href={`/map?caseId=${caseId}`} className={buttonVariants({ variant: "outline" })}><Map aria-hidden="true" /> Map</Link>}
        {canExport && <ExportDialog caseId={caseId} />}
      </CaseHeading>

      <CaseWorkspaceTabs caseId={caseId} />
    </div>
  );
}
