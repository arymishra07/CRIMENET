'use client';

import { ALL_FILES, useCaseEvidence } from '@/features/evidence/api/evidence';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';

/** The file behind a source, in the same sheet the evidence list opens. */
export function CitedFile({ caseId, evidenceFileId, page, onClose }: { caseId: string; evidenceFileId: string; page: number | null; onClose: () => void }) {
  const { data } = useCaseEvidence(caseId, ALL_FILES);
  const file = [...(data?.items ?? []), ...(data?.firs ?? [])].find((item) => item.id === evidenceFileId) ?? null;
  return <FileSheet file={file} page={page} onClose={onClose} />;
}
