'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useCan } from '@/lib/hooks/use-can';
import { SOURCE_LABEL, SOURCE_TYPES } from '../../api/evidence';
import { useAnswerFir, useFirOfCase, type FirAnswer, type FirOfCase } from '../../api/fir';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
type FirFile = Pick<FirOfCase['others'][number], 'id' | 'fileName' | 'question' | 'answers'>;
type Answer = FirAnswer['answer'];

const CHOICES: Record<Answer, string> = { THIS_CASE: 'The FIR of this case', OTHER_MATTER: 'An FIR of another matter', NOT_FIR: 'Not an FIR' };
const ASK = 'Is it the FIR of this case, an FIR of another matter, or not an FIR?';
const QUESTIONS: Record<NonNullable<FirFile['question']>, string> = {
  LOOKS_LIKE_FIR: `This looks like an FIR. ${ASK}`,
  NOT_RECOGNISED: `This was added as an FIR, but it was not recognised as one. ${ASK}`,
  NOT_ASKED: `Nobody has said yet whether this is an FIR. ${ASK}`,
  DISAGREES: `Both stay on record. ${ASK}`,
  NOT_CHECKED: `No text could be read in this file, so it was not checked for being an FIR. ${ASK}`,
};

/** What an officer says a file is. Every answer stays on record; a later one corrects it. */
export function FirAnswerForm({ caseId, file, isFir, mayAnswer }: { caseId: string; file: FirFile; isFir: boolean; mayAnswer: boolean }) {
  const [correcting, setCorrecting] = useState(false);
  const [answer, setAnswer] = useState<Answer | ''>('');
  const [reason, setReason] = useState('');
  const [type, setType] = useState('');
  const send = useAnswerFir(caseId);
  const [last] = file.answers;
  const open = Boolean(file.question) || correcting;
  // Where nothing takes a file for an FIR, "not an FIR" is no answer.
  const choices = Object.entries(CHOICES).filter(([value]) => value !== 'NOT_FIR' || isFir || file.question || last);
  const disagrees = file.question === 'DISAGREES';
  // Said of a file the case held already as something else, by an account that may only hand files in.
  const heldOtherwise = disagrees && !isFir && last?.answer !== 'NOT_FIR';
  const ready = answer && ((answer !== 'NOT_FIR' && !disagrees) || reason.trim().length >= 5);
  const submit = () => {
    if (!answer) return;
    send.mutate({
      evidenceFileId: file.id, answer, answersSeen: file.answers.length, ...(reason.trim() && { reason: reason.trim() }),
      ...(answer === 'NOT_FIR' && type && { sourceType: type as FirAnswer['sourceType'] }),
    }, { onSuccess: () => { setCorrecting(false); setAnswer(''); setReason(''); setType(''); } });
  };

  return (
    <div className="space-y-2">
      {last && (
        <p className="text-xs text-muted-foreground">
          {CHOICES[last.answer]}, said {last.atUpload && 'at upload '}by {last.by ?? 'an officer'} on {when.format(new Date(last.at))}{last.reason && `: ${last.reason}`}
          {file.answers.length > 1 && `. Earlier answers on record: ${file.answers.length - 1}`}
        </p>
      )}
      {file.question && <p className="border-l-2 border-attention pl-2">{disagrees && last && `An officer said "${CHOICES[last.answer]}", but it ${isFir ? 'is on record as an FIR here' : heldOtherwise ? 'is not on record as one here' : 'looks like one'}. `}{QUESTIONS[file.question]}{!isFir && !heldOtherwise && ' Until this is answered it is not used as proof.'}</p>}
      {mayAnswer && !open && (last || !isFir) && (
        <Button size="sm" variant="outline" onClick={() => setCorrecting(true)}>{last ? 'Correct this answer' : 'This is an FIR'}</Button>
      )}
      {mayAnswer && open && (
        <form aria-label={`What ${file.fileName} is`} className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (ready) submit(); }}>
          <NativeSelect size="sm" aria-label={`Answer for ${file.fileName}`} value={answer} onChange={(event) => setAnswer(event.target.value as Answer | '')}>
            <NativeSelectOption value="">Choose an answer</NativeSelectOption>
            {choices.map(([value, words]) => <NativeSelectOption key={value} value={value}>{words}</NativeSelectOption>)}
          </NativeSelect>
          {answer === 'NOT_FIR' && isFir && (
            <NativeSelect size="sm" aria-label={`Type of ${file.fileName}`} value={type} onChange={(event) => setType(event.target.value)}>
              <NativeSelectOption value="">Type not known</NativeSelectOption>
              {SOURCE_TYPES.filter((one) => one !== 'FIR').map((one) => <NativeSelectOption key={one} value={one}>{SOURCE_LABEL[one]}</NativeSelectOption>)}
            </NativeSelect>
          )}
          <Input
            aria-label={`Reason for the answer about ${file.fileName}`} placeholder={answer === 'NOT_FIR' ? 'Why it is not an FIR' : disagrees ? 'Why' : 'Reason, if any'}
            maxLength={1000} className="max-w-sm" value={reason} onChange={(event) => setReason(event.target.value)}
          />
          <Button size="sm" type="submit" disabled={!ready || send.isPending}>{send.isPending ? 'Saving...' : 'Save answer'}</Button>
          {correcting && <Button size="sm" type="button" variant="outline" onClick={() => setCorrecting(false)}>Cancel</Button>}
        </form>
      )}
      {send.error && <p role="alert" className="text-sm text-destructive">{send.error.message}</p>}
    </div>
  );
}

/** A bill for which somebody said "no" at upload is not listed beside the FIR. Its answer can be corrected at the file. */
export const isListed = ({ question, answers }: FirFile): boolean => Boolean(question) || answers.some(({ atUpload }) => !atUpload);

/** For a file the rules took for evidence. One that is asked about, or was answered for later, stands in the panel of the FIR. */
export function MarkAsFir({ caseId, fileId, fileName }: { caseId: string; fileId: string; fileName: string }) {
  const allowed = useCan('evidence', 'upload');
  const { data: fir } = useFirOfCase(caseId);
  const known = fir?.asked.find((file) => file.id === fileId);
  if (!allowed || !fir || (known && isListed(known)) || [fir.current, ...fir.others].some((file) => file?.id === fileId)) return null;
  return <FirAnswerForm caseId={caseId} file={known ?? { id: fileId, fileName, question: null, answers: [] }} isFir={false} mayAnswer />;
}
