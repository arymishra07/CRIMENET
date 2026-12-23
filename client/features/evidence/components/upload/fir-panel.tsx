'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan } from '@/lib/hooks/use-can';
import { useChooseFir, useFirOfCase, type FirOfCase } from '../../api/fir';
import { FirAnswerForm, isListed } from './fir-answer';
import { SeveralAnswers, neverAsked } from './fir-several';
import { UploadWizard } from './upload-wizard';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
type FirFile = FirOfCase['others'][number];

function OnRecord({ file, onOpen }: { file: FirFile; onOpen?: (id: string) => void }) {
  return (
    <>
      {onOpen
        ? <button type="button" className="break-all text-left font-medium text-primary underline" onClick={() => onOpen(file.id)}>{file.fileName}</button>
        : <span className="break-all font-medium">{file.fileName}</span>}
      , on record since {when.format(new Date(file.uploadedAt))}
      {file.beforeCase && ', before the case was registered'}
      {file.locked && '. It is locked: no virus scan has cleared it'}.
    </>
  );
}

function Choose({ caseId, file }: { caseId: string; file: FirFile }) {
  const [reason, setReason] = useState<string | null>(null);
  const choose = useChooseFir(caseId);
  if (reason === null) return <Button size="sm" variant="outline" onClick={() => setReason('')}>Make this the FIR of the case</Button>;
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); choose.mutate({ evidenceFileId: file.id, reason: reason.trim() }); }}>
      <Input aria-label={`Why ${file.fileName} is the FIR of the case`} placeholder="Reason" maxLength={1000} className="max-w-sm" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button size="sm" type="submit" disabled={reason.trim().length < 5 || choose.isPending}>{choose.isPending ? 'Saving...' : 'Save'}</Button>
      <Button size="sm" type="button" variant="outline" onClick={() => setReason(null)}>Cancel</Button>
      {choose.error && <p role="alert" className="w-full text-sm text-destructive">{choose.error.message}</p>}
    </form>
  );
}

/** The FIR has its own place in a case, apart from the evidence. A second one never replaces the first by itself. */
export function FirPanel({ caseId, questions, onOpen }: { caseId: string; questions?: string; onOpen?: (id: string) => void }) {
  const [uploading, setUploading] = useState(false);
  const fir = useFirOfCase(caseId, questions);
  const allowed = useCan('evidence', 'upload');
  const { current, others = [], asked = [], choices = [] } = fir.data ?? {};
  const listed = asked.filter(isListed);
  const several = neverAsked(listed);
  const chosen = choices.find((choice) => choice.reason);

  return (
    <section aria-label="FIR of this case" className="space-y-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">FIR of this case</h3>
          <p className="text-xs text-muted-foreground">An FIR is the complaint, not evidence. What it says has to be proved, so it is never used as proof here.</p>
          {fir.isPending && <p role="status">Looking for the FIR...</p>}
          {fir.isError && (
            <p className="text-destructive">
              It could not be loaded which file is the FIR. <button type="button" className="underline" onClick={() => void fir.refetch()}>Try again</button>
            </p>
          )}
          {fir.data && (current ? <p><OnRecord file={current} onOpen={onOpen} /></p> : <p>No FIR on file yet. The FIR number was typed in; the document itself is not in this case.</p>)}
          {chosen && chosen.evidenceFileId === current?.id && <p className="text-xs text-muted-foreground">Chosen by {chosen.by ?? 'an officer'} on {when.format(new Date(chosen.at))}: {chosen.reason}</p>}
          {current && <FirAnswerForm caseId={caseId} file={current} isFir mayAnswer={allowed} />}
        </div>
        {allowed && (
          <Button size="sm" variant="outline" aria-expanded={uploading} onClick={() => setUploading((open) => !open)}>{uploading ? 'Close FIR upload' : 'Upload FIR'}</Button>
        )}
      </div>
      {others.length > 0 && (
        <div className="space-y-2 border-t pt-2">
          <p>{current ? `There are ${others.length === 1 ? 'two' : others.length + 1} FIR files in this case. The one above is the current one. Also on record:` : 'FIR files on record that are not the FIR of this case:'}</p>
          <ul className="space-y-2">
            {others.map((file) => (
              <li key={file.id} className="space-y-1">
                <p><OnRecord file={file} onOpen={onOpen} /></p>
                <FirAnswerForm caseId={caseId} file={file} isFir mayAnswer={allowed} />
                {allowed && !file.ofOtherMatter && <Choose caseId={caseId} file={file} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      {allowed && several.length > 1 && <SeveralAnswers caseId={caseId} files={several} onOpen={onOpen} />}
      {listed.length > 0 && (
        <ul aria-label="Files an officer is asked about" className="space-y-3 border-t pt-2">
          {listed.map((file) => (
            <li key={file.id} className="space-y-1">
              <p><OnRecord file={file} onOpen={onOpen} /></p>
              <FirAnswerForm caseId={caseId} file={file} isFir={false} mayAnswer={allowed} />
            </li>
          ))}
        </ul>
      )}
      {uploading && <UploadWizard caseId={caseId} only="FIR" />}
    </section>
  );
}
