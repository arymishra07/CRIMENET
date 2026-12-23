'use client';

import { useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { downloadWithCode } from '@/features/auth/api/second-factor';
import { WhoApproves } from '@/features/cases/components/who-approves';
import { exportDownloadUrl, useCaseExports, useDecideExport, useExportPreview, type CaseExport, type ExportStep } from '@/features/cases/api/export-case';
import { PreviewList } from './export-preview';
import { PackageReleases } from './package-releases';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const STATES: Record<string, string> = {
  AWAITING_APPROVAL: 'Waits for a second officer', BUILDING: 'Being built', COMPLETED: 'Ready', FAILED: 'Failed', REFUSED: 'Refused', WITHDRAWN: 'Withdrawn',
};

function Export({ caseId, item }: { caseId: string; item: CaseExport }) {
  const [closing, setClosing] = useState<Exclude<ExportStep, 'approve'> | null>(null);
  const [reason, setReason] = useState('');
  const decide = useDecideExport(caseId, item.id);
  const preview = useExportPreview(caseId);
  const field = useId();
  const title = `Export of ${when.format(new Date(item.requestedAt))} by ${item.requestedBy}`;
  return (
    <li aria-label={title} className="space-y-2 py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={item.state === 'AWAITING_APPROVAL' ? 'secondary' : 'outline'}>{STATES[item.state] ?? item.state}</Badge>
        <span>{title}</span>
      </div>
      {item.reason && <p>Reason: &quot;{item.reason}&quot;</p>}
      {item.approvedBy && <p>Approved by {item.approvedBy}{item.approvedAt && `, ${when.format(new Date(item.approvedAt))}`}</p>}
      {item.closedBy && <p>{item.state === 'REFUSED' ? 'Refused' : 'Withdrawn'} by {item.closedBy}: &quot;{item.closeReason}&quot;</p>}
      {item.problem && <p>{item.problem}</p>}
      {item.state === 'COMPLETED' && (item.whyNoDownload ? <p className="text-muted-foreground">{item.whyNoDownload}</p> : (
        <a href={exportDownloadUrl(caseId, item.id)} onClick={(event) => void downloadWithCode(event)} className="font-medium underline">Download this package</a>
      ))}
      {item.state === 'COMPLETED' && <PackageReleases caseId={caseId} exportId={item.id} />}
      {item.state === 'AWAITING_APPROVAL' && !item.mayApprove && <WhoApproves caseId={caseId} />}
      <div className="flex flex-wrap gap-2">
        {item.mayApprove && !preview.data && <Button size="sm" variant="outline" disabled={preview.isPending} onClick={() => preview.mutate(item.id)}>Look at what it holds</Button>}
        {/* Only once the contents have been looked at: that is what is approved. */}
        {item.mayApprove && preview.data && <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ step: 'approve' })}>Approve</Button>}
        {item.mayRefuse && <Button size="sm" variant="secondary" onClick={() => setClosing('refuse')}>Refuse</Button>}
        {item.mayWithdraw && <Button size="sm" variant="secondary" onClick={() => setClosing('withdraw')}>Withdraw</Button>}
      </div>
      {item.mayApprove && preview.data && <PreviewList preview={preview.data} />}
      {closing && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            decide.mutate({ step: closing, reason: reason.trim() }, { onSuccess: () => setClosing(null) });
          }}
        >
          <label htmlFor={field} className="font-medium">Why it is {closing === 'refuse' ? 'refused' : 'withdrawn'} (at least 10 letters)</label>
          <Textarea id={field} value={reason} maxLength={2000} onChange={(event) => setReason(event.target.value)} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={reason.trim().length < 10 || decide.isPending}>{closing === 'refuse' ? 'Refuse this export' : 'Withdraw this export'}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setClosing(null)}>Cancel</Button>
          </div>
        </form>
      )}
      {(decide.error ?? preview.error) && <p role="alert" className="text-destructive">{(decide.error ?? preview.error)!.message}</p>}
    </li>
  );
}

/** Earlier exports and requests of this case, with what this officer may do about each. */
export function ExportList({ caseId }: { caseId: string }) {
  const exports = useCaseExports(caseId, true);
  if (exports.isPending) return <p className="text-xs text-muted-foreground">Loading earlier exports...</p>;
  if (exports.isError) return <p className="text-sm">Earlier exports could not be loaded.</p>;
  if (exports.data.length === 0) return null;
  return (
    <section aria-label="Exports of this case" className="border-t pt-3">
      <ul className="max-h-80 divide-y overflow-y-auto">{exports.data.map((item) => <Export key={item.id} caseId={caseId} item={item} />)}</ul>
    </section>
  );
}
