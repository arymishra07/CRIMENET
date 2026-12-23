'use client';

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useEvidenceDetail } from '@/features/evidence/api/file';
import { PAGED, VIEWABLE } from '@/features/evidence/components/detail/file-sheet';
import { MediaLimits } from '@/features/evidence/components/detail/media-facts';
import { MediaView } from '@/features/evidence/components/detail/media-view';
import { isRecording } from '@/features/evidence/components/detail/media-words';
import { PageView } from '@/features/evidence/components/detail/page-view';

/**
 * A file of another case, opened under a grant. Only the watermarked pages are offered:
 * its history and the rest of its case stay with the officers of that case.
 */
function Body({ fileId }: { fileId: string }) {
  const detail = useEvidenceDetail(fileId);
  if (detail.isPending) return <p role="status" className="px-4">Loading the file…</p>;
  if (detail.error) return <p role="alert" className="px-4 text-destructive">{detail.error.message}</p>;
  const { evidence } = detail.data;
  const type = evidence.detectedMimeType ?? '';

  return (
    <div className="overflow-y-auto px-4 pb-6">
      {isRecording(type) ? (
        <div className="space-y-4">
          <MediaView fileId={fileId} title={evidence.originalFileName} sound={type.startsWith('audio/')} />
          <MediaLimits />
        </div>
      ) : VIEWABLE.includes(type) ? (
        <PageView fileId={fileId} title={evidence.originalFileName} paged={PAGED.includes(type)} />
      ) : (
        <p className="text-sm text-muted-foreground">This kind of file cannot be shown on screen.</p>
      )}
    </div>
  );
}

export function GrantedFile({ fileId, title, onClose }: { fileId: string | null; title: string; onClose: () => void }) {
  return (
    <Sheet open={fileId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full data-[side=right]:sm:max-w-2xl">
        {fileId && (
          <>
            <SheetHeader>
              <SheetTitle className="break-all">{title}</SheetTitle>
              <SheetDescription>Shown because your request for it was approved.</SheetDescription>
            </SheetHeader>
            <Body fileId={fileId} />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
