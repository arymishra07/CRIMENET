'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAnswerFir, type FirOfCase } from '../../api/fir';

type FirFile = FirOfCase['asked'][number];

/** Papers from before the question was asked at upload. Only these: one that looks like an FIR is always looked at alone. */
export const neverAsked = (files: FirFile[]): FirFile[] => files.filter(({ question, answers }) => question === 'NOT_ASKED' && answers.length === 0);

/**
 * One reason for several papers. Each gets its own answer on record, under the name of the officer, and nothing is
 * ticked beforehand. Only "not an FIR" can be said here: an FIR is named one by one.
 */
export function SeveralAnswers({ caseId, files, onOpen }: { caseId: string; files: FirFile[]; onOpen?: (id: string) => void }) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const answer = useAnswerFir(caseId);
  // A paper another officer answered for in the meantime is not in the list any more.
  const chosen = files.filter(({ id }) => ticked.includes(id));
  const all = chosen.length === files.length;

  const save = async () => {
    const notSaved: string[] = [];
    for (const [i, file] of chosen.entries()) {
      setSaving(`Saving ${i + 1} of ${chosen.length}...`);
      try {
        await answer.mutateAsync({ evidenceFileId: file.id, answer: 'NOT_FIR', reason: reason.trim(), answersSeen: 0 });
      } catch (error) {
        notSaved.push(`${file.fileName}: ${error instanceof Error ? error.message : 'the answer was not saved'}`);
      }
    }
    setSaving(null);
    setFailed(notSaved);
    setTicked([]);
    if (notSaved.length === 0) setReason('');
  };

  return (
    <form aria-label="Papers that are not an FIR" className="space-y-2 border-t pt-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <p>
        Nobody has said yet whether these {files.length} papers are an FIR, so none of them can prove anything. If one of them is an FIR, answer for it below first.
        Then tick those that are not, and give the reason once.
      </p>
      <fieldset disabled={saving !== null} className="space-y-1">
        <legend className="sr-only">Papers without an answer</legend>
        <label className="flex items-center gap-2 text-muted-foreground">
          <input type="checkbox" checked={all} onChange={() => setTicked(all ? [] : files.map(({ id }) => id))} /> All {files.length}
        </label>
        <ul className="max-h-60 space-y-1 overflow-y-auto">
          {files.map(({ id, fileName }) => (
            <li key={id} className="flex items-start gap-2">
              <label className="flex items-start gap-2 break-all">
                <input type="checkbox" className="mt-1" checked={ticked.includes(id)} onChange={() => setTicked(ticked.includes(id) ? ticked.filter((one) => one !== id) : [...ticked, id])} />
                {fileName}
              </label>
              {onOpen && <button type="button" className="shrink-0 text-primary underline" aria-label={`Look at ${fileName}`} onClick={() => onOpen(id)}>Look at it</button>}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <Input aria-label="Why these papers are not an FIR" placeholder="Why they are not an FIR" maxLength={1000} className="max-w-sm" value={reason} onChange={(event) => setReason(event.target.value)} />
          <Button size="sm" type="submit" disabled={chosen.length === 0 || reason.trim().length < 5}>
            {saving ?? (chosen.length === 0 ? 'Say that they are not an FIR' : `Say that ${chosen.length} ${chosen.length === 1 ? 'is' : 'are'} not an FIR`)}
          </Button>
        </div>
      </fieldset>
      {failed.length > 0 && (
        <div role="alert" className="text-destructive">
          <p>Not saved for {failed.length}:</p>
          <ul>{failed.map((line) => <li key={line} className="break-all">{line}</li>)}</ul>
        </div>
      )}
    </form>
  );
}
