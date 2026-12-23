"use client";

import { useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCan } from '@/lib/hooks/use-can';
import { ALL_FILES, useCaseEvidence } from '@/features/evidence/api/evidence';
import { AmountChecks } from '@/features/evidence/components/amounts/amount-checks';
import { FileLinks } from '@/features/evidence/components/links/file-links';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';
import { AuthorisedReferences } from '@/features/evidence/components/references/authorised-references';
import type { EvidenceItem } from '@/features/evidence/components/vault/vault-grid';
import { PendingImports } from '@/features/evidence/components/import/pending-imports';
import { FirPanel } from '@/features/evidence/components/upload/fir-panel';
import { RecordingUploads } from '@/features/evidence/components/upload/recording-uploads';
import { UploadWizard } from '@/features/evidence/components/upload/upload-wizard';
import { OutsideChanges } from '@/features/security/components/outside/outside-changes';
import { VaultOrchestrator } from '@/features/evidence/components/vault/vault-orchestrator';

export function EvidenceTab({ caseId }: { caseId: string }) {
  const mayAdd = useCan('evidence', 'add', caseId);
  const [uploading, setUploading] = useState(false);
  const [open, setOpen] = useState<EvidenceItem | null>(null);
  const [limit, setLimit] = useState<number>();
  const evidence = useCaseEvidence(caseId, limit);
  const mayReadOutsideChanges = useCan('outsideChange', 'read');
  const { items = [], firs = [], unlisted = 0 } = evidence.data ?? {};
  const all = [...items, ...firs];
  const questions = all.filter(({ what }) => what?.question).map(({ id }) => id).sort().join();

  const upload = mayAdd && (
    <Button variant={uploading ? 'secondary' : 'default'} aria-expanded={uploading} onClick={() => setUploading((v) => !v)}>
      <Upload aria-hidden="true" /> {uploading ? 'Close upload' : 'Upload evidence'}
    </Button>
  );

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col gap-4">
      {mayReadOutsideChanges && <OutsideChanges caseId={caseId} />}
      <FirPanel caseId={caseId} questions={questions} onOpen={(id) => setOpen(all.find((file) => file.id === id) ?? null)} />
      {mayAdd && uploading ? <UploadWizard caseId={caseId} /> : null}
      <RecordingUploads caseId={caseId} />
      <PendingImports caseId={caseId} files={evidence.data?.pendingImports ?? []} />
      {evidence.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
          <p role="alert">
            The evidence list could not be loaded.
            <Button size="sm" variant="outline" className="ml-3" onClick={() => void evidence.refetch()}>Try again</Button>
          </p>
          {upload}
        </div>
      ) : (
        <>
          {unlisted > 0 && (
            <p role="status" className="text-sm">
              Only the newest {items.length} of {items.length + unlisted} files are listed.
              {!limit && <Button size="sm" variant="outline" className="ml-3" onClick={() => setLimit(ALL_FILES)}>List them all</Button>}
            </p>
          )}
          <VaultOrchestrator data={items} isLoading={evidence.isLoading} onOpen={setOpen} action={upload} />
        </>
      )}
      <AmountChecks caseId={caseId} files={all} papers={evidence.data?.papers ?? []} />
      <AuthorisedReferences caseId={caseId} files={all} />
      <FileLinks caseId={caseId} files={all} />
      <FileSheet file={open} onClose={() => setOpen(null)} />
    </div>
  );
}
