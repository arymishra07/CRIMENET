'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useCan } from '@/lib/hooks/use-can';
import type { PendingImport } from '../../api/evidence';
import { TYPE_LABEL } from './import-fields';
import { ImportPanel } from './import-panel';

/** Tables whose rows are not yet case records. */
export function PendingImports({ caseId, files }: { caseId: string; files: PendingImport[] }) {
  const [open, setOpen] = useState<PendingImport | null>(null);
  const canImport = useCan('evidence', 'upload');

  // The open file stays after its import succeeds, so the result can be read.
  if (!canImport || (files.length === 0 && !open)) return null;

  return (
    <div className="space-y-3">
      {files.length > 0 && (
        <div className="rounded-lg border p-4">
          <h3 className="text-sm font-semibold">Waiting to be imported</h3>
          <ul className="mt-2 divide-y">
            {files.map((file) => (
              <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  {file.title}
                  {file.importType && <span className="text-muted-foreground"> · {TYPE_LABEL[file.importType]}</span>}
                </span>
                <Button size="sm" variant="outline" onClick={() => setOpen(file)} aria-label={`Import records from ${file.title}`}>
                  Import records
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {open && <ImportPanel key={open.id} caseId={caseId} file={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
