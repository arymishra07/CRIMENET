'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useCan } from '@/lib/hooks/use-can';
import { toImport, toPendingImport } from '../../api/evidence';
import type { EvidenceDetail } from '../../api/file';
import { ImportPanel } from '../import/import-panel';
import { ImportResult } from '../import/import-result';
import { Section } from './section';

/** What was taken in from the table of a file, which rows were refused and why, and what is still to be imported. */
export function TableRows({ caseId, evidence }: { caseId: string; evidence: EvidenceDetail['evidence'] }) {
  const [open, setOpen] = useState(false);
  const canImport = useCan('evidence', 'upload');
  const { importSummary } = evidence;
  const file = importSummary ? toImport(evidence) : toPendingImport(evidence);
  if (!importSummary && !file && !open) return null;

  // Rows that are in are known again, so a table with refused rows can be taken once more, with other columns.
  const isAgain = importSummary && importSummary.errorRows.length > 0 && !importSummary.otherSheets?.length;
  return (
    <Section title="Rows of this table">
      {open ? null : importSummary ? <ImportResult outcome={importSummary} onAnother={canImport ? () => setOpen(true) : undefined} /> : <p className="text-sm">The rows of this table are not part of the case yet.</p>}
      {file && canImport && !open && (!importSummary || isAgain) && (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{importSummary ? 'Import this table again' : 'Import records'}</Button>
      )}
      {open && file && <ImportPanel caseId={caseId} file={file} onClose={() => setOpen(false)} />}
    </Section>
  );
}
