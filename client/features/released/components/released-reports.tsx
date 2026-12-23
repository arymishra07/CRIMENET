'use client';

import { FileText } from 'lucide-react';
import { PageFrame } from '@/components/app-shell/page-frame';
import { downloadWithCode } from '@/features/auth/api/second-factor';
import { ErrorState, LoadingState } from '@/features/cases/components/states';
import { formatIST } from '@/features/cases/lib/format';
import { releasedDownloadUrl, useReleasedPackages } from '../api/released';

/** The one page of a public prosecutor: what was released to them by name, and nothing else. */
export function ReleasedReports() {
  const packages = useReleasedPackages();
  return (
    <PageFrame title="Released reports" description="Reports an officer has released to you, until the time stated. Each opening is written to the audit log under your name." icon={FileText}>
      {packages.isPending ? <LoadingState label="Loading what was released to you..." /> : packages.isError ? (
        <ErrorState title="The released reports could not be loaded" message={packages.error.message} onRetry={() => void packages.refetch()} />
      ) : packages.data.length === 0 ? (
        <p className="text-sm">Nothing is released to you at present. A release that has ended or was withdrawn is not listed. Ask the station for a new one.</p>
      ) : (
        <ul className="divide-y border-y text-sm">
          {packages.data.map((one) => (
            <li key={one.id} aria-label={`Case ${one.caseNumber}`} className="space-y-1 py-4">
              <h2 className="text-base font-semibold">Case {one.caseNumber}</h2>
              <p>Released by {one.releasedBy}, {formatIST(one.releasedAt)}. Open until {formatIST(one.until)}.</p>
              <p>Reason: &quot;{one.reason}&quot;</p>
              {one.canOpen ? (
                <a href={releasedDownloadUrl(one.id)} onClick={(event) => void downloadWithCode(event)} className="font-medium underline">Download the package</a>
              ) : <p>This package may no longer be opened. Ask {one.releasedBy} for a new one.</p>}
              <p className="break-all font-mono text-xs text-muted-foreground">SHA-256 {one.sha256}</p>
            </li>
          ))}
        </ul>
      )}
    </PageFrame>
  );
}
