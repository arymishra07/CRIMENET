"use client";

import React from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, FileSignature, Loader2, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { downloadWithCode } from '@/features/auth/api/second-factor';
import { exportDownloadUrl, requestExport } from '@/features/cases/api/export-case';

export function TimelineExport({ caseId, className = '' }: { caseId?: string; className?: string }) {
  const exporting = useMutation({ mutationFn: (id: string) => requestExport(id) });
  const waits = exporting.data?.status === 'AWAITING_APPROVAL';

  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      <Button variant="outline" size="sm" onClick={() => window.print()}>
        <Printer /> Print timeline
      </Button>
      {caseId ? (
        <Button
          variant="outline"
          size="sm"
          // Asked for once is enough: a second press would make a second request.
          disabled={exporting.isPending || waits}
          onClick={() => exporting.mutate(caseId)}
          title="A signed ZIP of redacted copies of the case's files and the custody log"
        >
          {exporting.isPending ? <Loader2 className="animate-spin" /> : <FileSignature />}
          Export signed case package
        </Button>
      ) : null}
      {waits ? (
        <span role="status" className="text-sm">Sent for approval. A second officer has to approve it under Export on this case before there is a package.</span>
      ) : null}
      {exporting.data?.status === 'COMPLETED' ? (
        <a href={exportDownloadUrl(caseId!, exporting.data.id)} onClick={(event) => void downloadWithCode(event)} className="inline-flex items-center gap-1 text-sm font-medium underline">
          <Download className="size-3.5" /> Download package
        </a>
      ) : null}
      {exporting.isError ? <span role="alert" className="text-sm text-destructive">{exporting.error.message}</span> : null}
    </div>
  );
}
