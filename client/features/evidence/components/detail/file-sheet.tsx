'use client';

import { useRef } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useEvidenceDetail } from '../../api/file';
import { mayProve } from '../../api/what-file';
import { BeforeUpload } from './before-upload';
import { CustodyPanel } from '../integrity/custody-panel';
import { MarkAsFir } from '../upload/fir-answer';
import { FileChecks } from './file-checks';
import { Integrity, OutsideNotice, ReadDetails, ScanNotice, Steps } from './file-facts';
import { FrameLinks } from './frame-links';
import { KeptSteps } from './how-kept';
import { LockedPdf } from './locked-pdf';
import { MediaPanel } from './media-panel';
import { isRecording } from './media-words';
import { Opinions, StartChecks } from './opinions';
import { OriginalDownload } from './original-download';
import { PageView, type PageViewHandle } from './page-view';
import { SecondReader } from './second-reader';
import { Section } from './section';
import { SignatureFacts } from './signature-facts';
import { TableRows } from './table-rows';
import { FirFields, TextCheckView } from './text-check';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
export const VIEWABLE = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/gif', 'image/bmp', 'image/tiff', 'text/plain', 'text/csv', 'application/json'];
/** Kinds the server draws as more than one page. */
export const PAGED = ['application/pdf', 'image/tiff', 'text/plain', 'text/csv', 'application/json'];

function FileBody({ fileId, page, onClose }: { fileId: string; page?: number | null; onClose: () => void }) {
  const detail = useEvidenceDetail(fileId);
  const viewer = useRef<PageViewHandle>(null);
  if (detail.isPending) return <p role="status" className="p-4">Loading the file...</p>;
  if (detail.error) return <p role="alert" className="p-4 text-destructive">{detail.error.message}</p>;
  const { evidence, entities, signatureCheck, textCheck, howKept, readingNotes, needsPassword } = detail.data;
  const type = evidence.detectedMimeType ?? '';
  const openPage = !evidence.locked && VIEWABLE.includes(type) ? (at: number) => viewer.current?.open(at) : undefined;

  return (
    <div className="space-y-4 overflow-y-auto px-4 pb-6">
      {evidence.changedOutsideAt && <OutsideNotice fileId={fileId} />}
      <ScanNotice fileId={fileId} evidence={evidence} />
      {evidence.what?.note && <p className="rounded-md border border-attention p-3 text-sm">{evidence.what.note}</p>}
      {needsPassword && !evidence.locked && <LockedPdf fileId={fileId} />}
      {readingNotes?.map((note) => <p key={note} className="rounded-md border border-attention p-3 text-sm">{note}</p>)}
      {/* A grant to view one file carries no fingerprint. Its holder has no say in what the file is. */}
      {evidence.sha256Hash && evidence.caseId && evidence.what?.kind === 'EVIDENCE' && !isRecording(type) && (
        <MarkAsFir caseId={evidence.caseId} fileId={fileId} fileName={evidence.originalFileName} />
      )}
      {isRecording(type) ? (
        <MediaPanel fileId={fileId} title={evidence.originalFileName} type={type} locked={Boolean(evidence.locked) && evidence.scanState !== 'TOO_LARGE_FOR_SCANNER'} />
      ) : evidence.locked ? null : VIEWABLE.includes(type) ? (
        <PageView ref={viewer} fileId={fileId} title={evidence.originalFileName} paged={PAGED.includes(type)} startAt={page} />
      ) : (
        <p className="text-sm text-muted-foreground">This kind of file has no page view.</p>
      )}
      {evidence.caseId && evidence.sha256Hash && !evidence.locked && <TableRows caseId={evidence.caseId} evidence={evidence} />}
      {/* A grant to view one file carries nothing that its checks say. */}
      {evidence.sha256Hash && evidence.caseId && (
        <Section title="Checks of this file"><FileChecks caseId={evidence.caseId} fileId={fileId} onOpenPage={openPage} onClose={onClose} /></Section>
      )}
      {type.startsWith('image/') && !evidence.locked && (
        <Section title="Videos that look like this picture"><FrameLinks fileId={fileId} isPicture maySearch={mayProve(evidence)} /></Section>
      )}
      <Section title="How this file is kept">
        {howKept && <KeptSteps kept={howKept} />}
        <Integrity fileId={fileId} />
      </Section>
      {signatureCheck && (
        <Section title="Signatures in the PDF">
          <SignatureFacts check={signatureCheck} />
        </Section>
      )}
      {evidence.sha256Hash && (
        <Section title="Time before upload">
          <BeforeUpload fileId={fileId} />
        </Section>
      )}
      {/* A grant to view one file carries no fingerprint, so there is no history to draw. */}
      {evidence.sha256Hash && (
        <Section title="Chain of custody">
          <CustodyPanel evidence={evidence} />
        </Section>
      )}
      {evidence.sha256Hash && !evidence.locked && <StartChecks fileId={fileId} />}
      {/* Members of the case read these; a grant to view one file does not carry them. */}
      {evidence.sha256Hash && (
        <Section title="Opinions of forensic experts">
          <Opinions fileId={fileId} />
        </Section>
      )}
      {evidence.sha256Hash && !evidence.locked && (
        <Section title="Original file">
          <OriginalDownload fileId={fileId} fileName={evidence.originalFileName} />
        </Section>
      )}
      {/* A grant to view one file carries nothing that was read out of it. */}
      {evidence.sha256Hash && (textCheck || type === 'application/pdf') && (
        <Section title="Text of the file and its pages">
          <TextCheckView check={textCheck ?? null} onOpenPage={openPage} />
        </Section>
      )}
      {textCheck?.fir && (
        <Section title="Read from the police report">
          <FirFields fileId={fileId} fir={textCheck.fir} onOpenPage={openPage} />
        </Section>
      )}
      {evidence.sha256Hash && !evidence.locked && type === 'application/pdf' && <SecondReader fileId={fileId} onOpenPage={openPage} />}
      <Section title="Picked out of the file">
        <ReadDetails entities={entities} onOpenPage={openPage} />
      </Section>
      <Section title="What was done with it">
        <Steps fileId={fileId} />
      </Section>
    </div>
  );
}

/**
 * One evidence file: its page, whether it is unchanged, and what was read from it. `page` is left out
 * when the file itself is opened, and is null for a finding that records no page.
 */
export function FileSheet({ file, page, onClose }: { file: { id: string; title: string; uploadedAt: string } | null; page?: number | null; onClose: () => void }) {
  return (
    <Sheet open={file !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full data-[side=right]:sm:max-w-2xl">
        {file && (
          <>
            <SheetHeader>
              <SheetTitle className="break-all">{file.title}</SheetTitle>
              <SheetDescription>Added {when.format(new Date(file.uploadedAt))}</SheetDescription>
            </SheetHeader>
            <FileBody key={`${file.id}:${page}`} fileId={file.id} page={page} onClose={onClose} />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
