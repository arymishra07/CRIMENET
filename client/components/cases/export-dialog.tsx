'use client';

import { useId, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { downloadWithCode } from '@/features/auth/api/second-factor';
import { exportDownloadUrl, useExportPreview, useRequestExport } from '@/features/cases/api/export-case';
import { ExportList } from './export-list';
import { PreviewList } from './export-preview';

export function ExportDialog({ caseId }: { caseId: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState('');
  const exporting = useRequestExport(caseId);
  const preview = useExportPreview(caseId);
  const field = useId();
  const record = exporting.data;
  const given = reason.trim();
  const error = exporting.error ?? preview.error;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        setIsOpen(open);
        if (open) return;
        exporting.reset();
        preview.reset();
        setReason('');
      }}
    >
      <DialogTrigger render={<Button variant="outline" className="gap-2" />}>
        <Download className="w-4 h-4" /> Export case
      </DialogTrigger>

      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Export this case</DialogTitle>
          <DialogDescription>
            A signed ZIP with redacted text copies of the files, the comparisons, the custody record and a PDF summary. Original files are not in it. What cannot be redacted with certainty stays out and is listed.
          </DialogDescription>
        </DialogHeader>

        {record ? (
          <div className="flex flex-col gap-3">
            {record.status === 'AWAITING_APPROVAL' ? (
              <p role="status" className="text-sm font-medium">Asked for. A second officer has to approve it here before the package is made.</p>
            ) : (
              <>
                <p role="status" className="text-sm font-medium">The package is ready.</p>
                <p className="text-sm text-muted-foreground">
                  {record.ledgerAnchorId
                    ? 'Its fingerprint is recorded on the ledger.'
                    : 'The ledger could not be reached, so its fingerprint is not recorded there.'}
                </p>
                <a href={exportDownloadUrl(caseId, record.id)} onClick={(event) => void downloadWithCode(event)} className="text-sm font-medium underline">
                  Download package
                </a>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <label htmlFor={field} className="text-sm font-medium">Reason</label>
            <Textarea id={field} value={reason} maxLength={2000} aria-describedby={`${field}-help`} onChange={(event) => setReason(event.target.value)} />
            <p id={`${field}-help`} className="text-xs text-muted-foreground">
              Needed for a SENSITIVE or RESTRICTED case, at least 10 letters. A second officer then has to approve the export. It is written to the audit log under your name.
            </p>
            {preview.data && <PreviewList preview={preview.data} />}
            {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => preview.mutate(undefined)} disabled={preview.isPending || exporting.isPending}>
                {preview.isPending ? 'Looking' : 'Show what goes in'}
              </Button>
              <Button onClick={() => exporting.mutate(given || undefined)} disabled={exporting.isPending}>
                {exporting.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {exporting.isPending ? 'Building the package' : 'Export'}
              </Button>
            </div>
          </div>
        )}
        {isOpen && <ExportList caseId={caseId} />}
      </DialogContent>
    </Dialog>
  );
}
