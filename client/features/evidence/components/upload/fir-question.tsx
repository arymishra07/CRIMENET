'use client';

import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { FirAnswer } from '../../api/fir';

type Said = FirAnswer['answer'];
export interface WaitingFile { key: string; file: File; firAnswer?: Said }

const ANSWERS: Array<[Said, string]> = [['NOT_FIR', 'No'], ['THIS_CASE', 'Yes, the FIR of this case'], ['OTHER_MATTER', 'Yes, an FIR of another matter']];
const GIVEN_AS_PAPER = ['BANK_STATEMENT', 'CDR', 'CRIMINAL_DB'];

/** Papers only. A picture is one when it was given as a paper: any other may be of a street. */
export function isAskedAbout({ name, type }: File, sourceType: string): boolean {
  if (sourceType === 'FIR') return false;
  return /\.(pdf|docx?)$/i.test(name) || type === 'application/pdf' || (type.startsWith('image/') && GIVEN_AS_PAPER.includes(sourceType));
}

/** Files that are not sent before somebody has said whether each is an FIR. Nothing is chosen beforehand. */
export function FirQuestion({ files, sourceType, onChange, onSend }: {
  files: WaitingFile[]; sourceType: string; onChange: (files: WaitingFile[]) => void; onSend: () => void;
}) {
  const open = files.filter(({ file, firAnswer }) => !firAnswer && isAskedAbout(file, sourceType));
  const answer = (which: WaitingFile[], firAnswer: Said) => onChange(files.map((one) => (which.includes(one) ? { ...one, firAnswer } : one)));

  return (
    <>
      <p role="status" id="fir-question-state" className={files.length ? 'text-sm font-medium' : 'sr-only'}>
        {open.length > 0 && `${open.length} ${open.length === 1 ? 'file waits for an answer and has' : 'files wait for an answer and have'} not been sent.`}
        {files.length > 0 && open.length === 0 && 'Ready to be sent.'}
      </p>
      {files.length > 0 && (
        <div className="space-y-3 rounded-lg border border-attention p-3 text-sm">
          <p className="text-xs text-muted-foreground">
            An FIR is the complaint, not evidence, so it is kept apart. It can also be typed or written by hand, without the printed form: say yes for such a complaint too.
          </p>
          {files.map((one) => (
            <div key={one.key} className="flex items-start justify-between gap-2">
              {isAskedAbout(one.file, sourceType) ? (
                <fieldset className="min-w-0 space-y-1">
                  <legend className="break-all font-medium">Is this an FIR? <span className="font-normal">{one.file.name}</span></legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {ANSWERS.map(([value, words]) => (
                      <label key={value} className="flex items-center gap-1.5">
                        <input type="radio" name={`fir-${one.key}`} value={value} checked={one.firAnswer === value} onChange={() => answer([one], value)} />
                        {words}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : <p className="break-all">{one.file.name}</p>}
              <Button size="sm" variant="ghost" aria-label={`Do not send ${one.file.name}`} onClick={() => onChange(files.filter((other) => other !== one))}><X aria-hidden /></Button>
            </div>
          ))}
          {open.length > 1 && (
            <div role="group" aria-labelledby="fir-question-all" className="flex flex-wrap items-center gap-2 border-t pt-2">
              <span id="fir-question-all">One answer for the {open.length} files without one</span>
              {ANSWERS.map(([value, words]) => <Button key={value} size="sm" variant="outline" onClick={() => answer(open, value)}>{words}</Button>)}
            </div>
          )}
          <Button size="sm" disabled={open.length > 0} aria-describedby="fir-question-state" onClick={onSend}>Send {files.length === 1 ? 'this file' : `these ${files.length} files`}</Button>
        </div>
      )}
    </>
  );
}
