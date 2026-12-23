'use client';

import { Button } from '@/components/ui/button';
import { OutsideChanges } from '@/features/security/components/outside/outside-changes';
import { useCan } from '@/lib/hooks/use-can';
import { useIntegrityCheck, useProcessingSteps, useReadAgain, useVirusScan, type EvidenceDetail } from '../../api/file';

const STEP_NAMES: Record<string, string> = {
  INIT: 'Received',
  UPLOAD_IN_PARTS: 'Sent in parts',
  FINGERPRINT: 'Fingerprints taken from the stored file',
  VIRUS_SCAN: 'Virus scan',
  KEEP_ORIGINAL: 'Original made and compared',
  FILE_TIMES: 'Times in the file read',
  ANCHOR_ORIGINAL: 'Fingerprint recorded on the ledger',
  PDF_SIGNATURES: 'Signatures in the PDF checked',
  FACES: 'Faces checked',
  MEDIA_READ: 'Tracks and times read',
  MEDIA_PICTURES: 'Overview made',
  MEDIA_PLAYING_COPY: 'Copy that plays made',
  READ_PAGES: 'Pages read',
  FILE_PICTURES: 'Pictures in the file read',
  IMPORT: 'Rows taken in as records',
  PERSIST_CHUNKS: 'Text read',
  FIR_CHECK: 'Checked for being an FIR',
  ANALYZE: 'Names and numbers picked out',
  LINK_ENTITIES: 'People linked to the case',
  EMBED_INDEX: 'Added to meaning search',
  COMPLETE: 'Finished',
  FIND_COPIES: 'Compared with the other files of the case',
};
const STEP_STATES: Record<string, string> = { COMPLETED: 'Done', SKIPPED: 'Not done', ERROR: 'Failed', RUNNING: 'Running' };

const LABELS: Record<string, string> = {
  accused: 'Read as accused',
  complainant: 'Complainant',
  witness: 'Witnesses',
  victim: 'Victims',
  person: 'People',
  mobile: 'Mobile numbers',
  vehicle: 'Vehicles',
  location: 'Places',
  date: 'Dates',
};

const STORED: Record<string, string> = {
  MATCH: 'Unchanged since it was received.',
  MISMATCH: 'CHANGED: it does not match the fingerprint taken when it was received.',
  MISSING: 'MISSING: the file is no longer in the store.',
  NOT_CHECKED: 'Could not be checked. Try again later.',
};
const LEDGER: Record<string, string> = {
  MATCH: 'Holds the same fingerprint.',
  MISMATCH: 'HOLDS A DIFFERENT FINGERPRINT.',
  MISSING: 'THE ENTRY IS GONE: one was made, but the ledger no longer has it.',
  NOT_ANCHORED: 'Holds nothing for this file, so it cannot confirm it.',
  NOT_CHECKED: 'Could not be asked. Try again later.',
};
const WORKING: Record<string, string> = {
  MATCH: 'The same as the original.',
  REPLACED: 'IT HAD BEEN CHANGED. It was thrown away, reported, and made again from the original.',
  NOT_MADE: 'None at the moment. It is made when something reads the file.',
  NOT_CHECKED: 'Could not be compared. Try again later.',
};
const BAD = ['MISMATCH', 'MISSING'];

export function Integrity({ fileId }: { fileId: string }) {
  const check = useIntegrityCheck(fileId);
  const allowed = useCan('evidence', 'verify');
  const result = check.data;
  if (!allowed) return null;

  return (
    <div className="space-y-2">
      <Button size="sm" variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>
        {check.isPending ? 'Comparing...' : 'Compare now'}
      </Button>
      {check.error && <p role="alert" className="text-sm text-destructive">{check.error.message}</p>}
      {result && (
        <div role="status" className={`space-y-2 rounded-md border p-3 text-sm ${BAD.includes(result.stored) || BAD.includes(result.ledger) ? 'border-destructive' : ''}`}>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">Stored file</dt>
            <dd className={BAD.includes(result.stored) ? 'text-destructive' : ''}>{STORED[result.stored] ?? result.stored}</dd>
            <dt className="text-muted-foreground">Ledger</dt>
            <dd className={BAD.includes(result.ledger) ? 'text-destructive' : ''}>{LEDGER[result.ledger] ?? result.ledger}</dd>
            {result.stored === 'MATCH' && result.working && (
              <>
                <dt className="text-muted-foreground">Working copy</dt>
                <dd className={result.working === 'REPLACED' ? 'text-destructive' : ''}>{WORKING[result.working] ?? result.working}</dd>
              </>
            )}
            {result.copies?.map((copy) => (
              <div key={copy.id} className="contents">
                <dt className="text-muted-foreground">Copy ({copy.kind.toLowerCase().replaceAll('_', ' ')})</dt>
                <dd className={BAD.includes(copy.stored) ? 'text-destructive' : ''}>{copy.stored === 'MATCH' ? 'Unchanged since it was made.' : STORED[copy.stored] ?? copy.stored}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">This says whether the file changed after it was received, not who made it or whether it is true.</p>
        </div>
      )}
    </div>
  );
}

export function OutsideNotice({ fileId }: { fileId: string }) {
  const mayRead = useCan('outsideChange', 'read');
  return (
    <div className="space-y-2 rounded-md border border-destructive p-3 text-sm">
      <p role="alert" className="text-destructive">This file was changed outside the application.</p>
      <p>It is kept as it is, but it cannot be opened, checked or exported until an administrator and the officer in charge have looked at it and the right file is in its place.</p>
      {mayRead && <OutsideChanges evidenceFileId={fileId} />}
    </div>
  );
}

const SCAN_NOTES: Record<string, string> = {
  QUARANTINED: 'The virus scanner flagged this file. It is kept, but it cannot be opened.',
  ERROR: 'The virus scanner could not check this file.',
  PENDING_SCAN: 'No virus scanner has checked this file.',
  SCAN_UNAVAILABLE: 'No virus scanner has checked this file.',
};

/** Nothing for a clean file, unless only a stand-in looked at it. Says so when a file opens although nobody scanned it. */
export function ScanNotice({ fileId, evidence }: { fileId: string; evidence: EvidenceDetail['evidence'] }) {
  const scan = useVirusScan(fileId);
  const allowed = useCan('evidence', 'upload');
  const state = evidence.scanState;
  if (state === 'CLEAN' && evidence.scanEngine?.startsWith('stand-in')) {
    return <p className="rounded-md border border-attention p-3 text-sm">No real virus scanner has checked this file. A stand-in for tests let it through.</p>;
  }
  if (!state || state === 'CLEAN') return null;
  if (state === 'TOO_LARGE_FOR_SCANNER') {
    return (
      <p className="rounded-md border border-attention p-3 text-sm">
        No virus scanner has checked this file: it is larger than the scanner takes. It cannot be downloaded or exported. If it is a
        recording, its times and pictures are read by a closed-off reader and can be seen here.
      </p>
    );
  }
  const flagged = state === 'QUARANTINED';
  return (
    <div className={`space-y-2 rounded-md border p-3 text-sm ${flagged ? 'border-destructive text-destructive' : 'border-attention'}`}>
      <p>
        {SCAN_NOTES[state]}
        {!flagged && (evidence.locked ? ' It opens once a scan has cleared it.' : ' It opens only because this server allows unscanned files.')}
      </p>
      {!flagged && allowed && (
        <Button size="sm" variant="outline" disabled={scan.isPending} onClick={() => scan.mutate()}>
          {scan.isPending ? 'Scanning...' : 'Scan now'}
        </Button>
      )}
      {scan.error && <p role="alert" className="text-destructive">{scan.error.message}</p>}
      {scan.data && scan.data !== 'CLEAN' && <p role="status">The scan did not clear the file.</p>}
    </div>
  );
}

export function ReadDetails({ entities, onOpenPage }: { entities: EvidenceDetail['entities']; onOpenPage?: (page: number) => void }) {
  if (entities.length === 0) return <p className="text-sm text-muted-foreground">Nothing was picked out of this file.</p>;
  // Each value once, with every page it was read from.
  const groups = new Map<string, Map<string, Set<number>>>();
  for (const entity of entities) {
    const values = groups.get(entity.label) ?? new Map<string, Set<number>>();
    groups.set(entity.label, values);
    const pages = values.get(entity.text) ?? new Set<number>();
    values.set(entity.text, pages);
    if (entity.locator) pages.add(entity.locator.page);
  }
  return (
    <>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        {[...groups].map(([label, values]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{LABELS[label] ?? label}</dt>
            <dd className="flex flex-wrap items-baseline gap-x-3">
              {[...values].map(([value, pages]) => (
                <span key={value}>
                  <span>{value}</span>
                  {onOpenPage && [...pages].sort((a, b) => a - b).map((page) => (
                    <button key={page} type="button" className="ml-1 text-xs text-primary underline" aria-label={`Open page ${page}`} onClick={() => onOpenPage(page)}>
                      page {page}
                    </button>
                  ))}
                </span>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">Read by software. Check each against the file before relying on it.</p>
    </>
  );
}

export function Steps({ fileId }: { fileId: string }) {
  const steps = useProcessingSteps(fileId);
  const again = useReadAgain(fileId);
  const allowed = useCan('evidence', 'upload');
  if (steps.isPending) return <p role="status" className="text-sm">Loading...</p>;
  if (steps.error) return <p role="alert" className="text-sm text-destructive">{steps.error.message}</p>;
  // A step that was retried shows its latest outcome.
  const latest = new Map(steps.data.map((step) => [step.stage, step]));
  // These two are left out only when their service is not started, so reading again helps once it is.
  const incomplete = [...latest.values()].some(({ stage, status }) => status === 'ERROR' || (status === 'SKIPPED' && ['ANALYZE', 'FACES'].includes(stage)));
  return (
    <div className="space-y-2">
      <ol className="space-y-1 text-sm">
        {[...latest.values()].map((step) => (
          <li key={step.stage}>
            <span className={step.status === 'ERROR' ? 'text-destructive' : ''}>
              {STEP_NAMES[step.stage] ?? step.stage}: {STEP_STATES[step.status] ?? step.status}
              {step.progress && (step.status === 'RUNNING' ? `, page ${step.progress.done} of ${step.progress.total}` : `, ${step.progress.done} of ${step.progress.total} pages`)}
            </span>
            {step.error && <span className="block text-xs text-muted-foreground">{step.error}</span>}
          </li>
        ))}
      </ol>
      {incomplete && allowed && (again.isSuccess ? (
        <p role="status" className="text-sm">Asked for. Open the file again in a moment to see the new steps.</p>
      ) : (
        <Button size="sm" variant="outline" disabled={again.isPending} onClick={() => again.mutate()}>
          {again.isPending ? 'Asking...' : 'Read again'}
        </Button>
      ))}
      {again.error && <p role="alert" className="text-sm text-destructive">{again.error.message}</p>}
    </div>
  );
}
