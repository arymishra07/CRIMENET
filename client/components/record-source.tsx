'use client';

import dynamic from 'next/dynamic';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useEvidenceDetail } from '@/features/evidence/api/file';
import { cn } from '@/lib/utils';

const FileSheet = dynamic(() => import('@/features/evidence/components/detail/file-sheet').then((m) => m.FileSheet), { ssr: false });

/** Where a line can be read again: the file, and the row of it when the import wrote it down. */
export interface RecordSource {
  evidenceId: string | null;
  fileName: string | null;
  row: number | null;
}

/** `calls.csv, row 14`, which opens the file. A record without a file says so. */
export function SourceLink({ source, onOpen, className }: { source: RecordSource; onOpen: (evidenceId: string) => void; className?: string }) {
  if (!source.evidenceId) return <span className={cn('text-xs text-muted-foreground', className)}>No file is recorded</span>;
  const name = source.fileName ?? 'the file';
  return (
    <Button variant="link" size="xs" className={cn('h-auto max-w-full justify-start px-0 text-left whitespace-normal', className)}
      title={`Open ${name}`} onClick={() => onOpen(source.evidenceId!)}>
      <FileText aria-hidden="true" />
      <span className="break-all">{name}{source.row ? `, row ${source.row}` : ''}</span>
    </Button>
  );
}

/** The file behind a record, over the screen the officer is on. */
export function SourceSheet({ evidenceId, onClose }: { evidenceId: string | null; onClose: () => void }) {
  return evidenceId ? <OpenFile key={evidenceId} evidenceId={evidenceId} onClose={onClose} /> : null;
}

function OpenFile({ evidenceId, onClose }: { evidenceId: string; onClose: () => void }) {
  const { data, error } = useEvidenceDetail(evidenceId);
  if (error) return <p role="alert" className="text-sm text-destructive">The file could not be opened: {error.message}</p>;
  if (!data) return <p role="status" className="sr-only">Opening the file...</p>;
  return <FileSheet file={{ id: evidenceId, title: data.evidence.originalFileName, uploadedAt: data.evidence.uploadedAt }} onClose={onClose} />;
}
