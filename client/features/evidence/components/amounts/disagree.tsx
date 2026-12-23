'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { Note } from '@/features/cases/components/states';
import { useCan } from '@/lib/hooks/use-can';
import type { AmountCheck } from '../../api/amount-checks';
import { useContest, useCorrect, type Contest, type Correction, type NewContest } from '../../api/second-officer';
import { mayProve } from '../../api/what-file';
import { SAYS, type Show } from './names';
import { Field, readClaims, useValueFields } from './value-fields';

type Props = Show & { check: AmountCheck; corrections: Correction[] };
type Kind = Contest['basis']['kind'];
const BASES: Record<Kind, string> = {
  VALUE_READ_WRONG: 'A value was read wrongly',
  OTHER_FILE: 'Another file of this case shows it',
  RULE_DOES_NOT_FIT: 'The rule does not fit here',
  CALCULATION: 'The calculation is wrong',
  OUTSIDE_KNOWLEDGE: 'I know it from outside the case',
};

function CorrectForm({ onClose, ...props }: Props & { onClose: () => void }) {
  const correct = useCorrect(props.caseId);
  const [why, setWhy] = useState('');
  const { fields, ready } = useValueFields(props);
  return (
    <form
      aria-label="Correct a value" className="space-y-3 rounded-md border p-3"
      onSubmit={(event) => { event.preventDefault(); if (ready && why.trim()) correct.mutate({ ...ready, why: why.trim() }, { onSuccess: onClose }); }}
    >
      {fields}
      <Field label="Why it has to be corrected">
        {(id) => <Textarea id={id} value={why} maxLength={2000} rows={2} onChange={(event) => setWhy(event.target.value)} />}
      </Field>
      <Note>
        What was read stays as it is. Your correction is kept beside it with your name, compared with the page, and the checks run once more with it. If it does not match what
        was read on the page, a second officer looks at it.
      </Note>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!ready || !why.trim() || correct.isPending}>{correct.isPending ? 'Checking again...' : 'Save correction and check again'}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={correct.isPending} onClick={onClose}>Cancel</Button>
      </div>
      {correct.error && <p role="alert" className="text-destructive">{correct.error.message}</p>}
    </form>
  );
}

function ContestForm({ onClose, ...props }: Props & { onClose: () => void }) {
  const { check, caseId, files, papers } = props;
  const contest = useContest(caseId);
  const isOpen = check.outcome !== 'SUPPORTED' && check.outcome !== 'CONTRADICTED';
  const says = (['SUPPORTED', 'CONTRADICTED', 'INCONCLUSIVE'] as const).filter((one) => one !== check.outcome && !(isOpen && one === 'INCONCLUSIVE'));
  const [right, setRight] = useState<Contest['says'] | ''>('');
  const [kind, setKind] = useState<Kind | ''>('');
  const [reason, setReason] = useState('');
  const [given, setGiven] = useState<Record<string, string>>({});
  const value = useValueFields(props);
  const text = (name: string) => given[name]?.trim() ?? '';
  const put = (name: string) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setGiven((before) => ({ ...before, [name]: event.target.value }));

  const used = new Set(check.sources.flatMap(({ claim }) => claim?.observations.map(({ evidenceFileId }) => evidenceFileId) ?? []));
  // This rule reads totals from PDF files; the one for statements adds up tables.
  const choices = (check.scope.checked === 'invoice_total' ? papers : files.filter(mayProve)).filter(({ id }) => !used.has(id));
  const byPage = papers.some(({ id }) => id === text('file'));
  const number = Number(text('place'));

  function basis(): NewContest['basis'] | null {
    switch (kind) {
      case 'VALUE_READ_WRONG': return value.ready && { kind, ...value.ready };
      case 'OTHER_FILE': return text('file') && Number.isInteger(number) && number > 0 ? { kind, evidenceFileId: text('file'), place: byPage ? { page: number } : { row: number } } : null;
      case 'RULE_DOES_NOT_FIT': return text('requirement') ? { kind, requirement: text('requirement') } : null;
      case 'CALCULATION': return text('calculation') ? { kind, calculation: text('calculation') } : null;
      case 'OUTSIDE_KNOWLEDGE': return text('statement') && text('how') ? { kind, statement: text('statement'), how: text('how') } : null;
      default: return null;
    }
  }
  const ready = basis();
  const send = () => {
    if (ready && right && reason.trim()) contest.mutate({ findingId: check.id, says: right, reason: reason.trim(), basis: ready, expectedContests: check.contests.length });
  };

  if (contest.data) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role="status">{contest.data.answeredBefore ? 'This was checked before on this result. The answer from then is above.' : contest.data.contest.recheck ? 'Checked again. The answer is above, beside the result.' : 'Your view is kept. The check broke off; see above.'}</p>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    );
  }
  return (
    <form aria-label="I do not agree" className="space-y-3 rounded-md border p-3" onSubmit={(event) => { event.preventDefault(); send(); }}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="What is right?">
          {(id) => (
            <NativeSelect id={id} className="w-full" value={right} onChange={(event) => setRight(event.target.value as Contest['says'])}>
              <NativeSelectOption value="">Choose</NativeSelectOption>
              {says.map((one) => <NativeSelectOption key={one} value={one}>{SAYS[one]}</NativeSelectOption>)}
            </NativeSelect>
          )}
        </Field>
        <Field label="On what basis?">
          {(id) => (
            <NativeSelect id={id} className="w-full" value={kind} onChange={(event) => { setKind(event.target.value as Kind); contest.reset(); }}>
              <NativeSelectOption value="">Choose</NativeSelectOption>
              {(Object.keys(BASES) as Kind[]).filter((one) => one !== 'VALUE_READ_WRONG' || (check.basis === 'AS_READ' && readClaims(check).length > 0))
                .map((one) => <NativeSelectOption key={one} value={one}>{BASES[one]}</NativeSelectOption>)}
            </NativeSelect>
          )}
        </Field>
      </div>
      {kind === 'VALUE_READ_WRONG' && value.fields}
      {kind === 'OTHER_FILE' && (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="File">
            {(id) => (
              <NativeSelect id={id} className="w-full" value={text('file')} onChange={put('file')}>
                <NativeSelectOption value="">Choose a file</NativeSelectOption>
                {choices.map((file) => <NativeSelectOption key={file.id} value={file.id}>{file.title}</NativeSelectOption>)}
              </NativeSelect>
            )}
          </Field>
          <Field label={!text('file') || byPage ? 'Page' : 'Row'}>{(id) => <Input id={id} inputMode="numeric" value={given.place ?? ''} onChange={put('place')} />}</Field>
          <div className="md:col-span-2"><Note>The FIR cannot be named: it is the complaint, and it cannot prove itself.</Note></div>
        </div>
      )}
      {kind === 'RULE_DOES_NOT_FIT' && (
        <Field label="What does not hold?">
          {(id) => (
            <NativeSelect id={id} className="w-full" value={text('requirement')} onChange={put('requirement')}>
              <NativeSelectOption value="">Choose</NativeSelectOption>
              {check.requirements.map(({ id: key, name }) => <NativeSelectOption key={key} value={key}>{name}</NativeSelectOption>)}
            </NativeSelect>
          )}
        </Field>
      )}
      {kind === 'CALCULATION' && (
        <Field label="Your calculation">
          {(id) => (
            <>
              <Input id={id} className="font-mono" value={given.calculation ?? ''} maxLength={200} placeholder="1,05,000 + 18,900 = 1,23,900" onChange={put('calculation')} />
              <Note>Numbers, + - x and brackets, with the result behind =.</Note>
            </>
          )}
        </Field>
      )}
      {kind === 'OUTSIDE_KNOWLEDGE' && (
        <>
          <Field label="What do you know?">{(id) => <Textarea id={id} rows={2} maxLength={2000} value={given.statement ?? ''} onChange={put('statement')} />}</Field>
          <Field label="How do you know it?">{(id) => <Input id={id} maxLength={2000} value={given.how ?? ''} placeholder="A call, a visit" onChange={put('how')} />}</Field>
          <Note>This is kept as your statement. It cannot be checked from the papers, so it does not change a result.</Note>
        </>
      )}
      <Field label="Your reason">{(id) => <Textarea id={id} rows={2} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />}</Field>
      <Note>The original files are read again and the rule runs once more with your basis. The result, your view and the answer stay beside each other. Where they still differ, a second officer looks.</Note>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!ready || !right || !reason.trim() || contest.isPending}>{contest.isPending ? 'Checking again...' : 'Check again with this'}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={contest.isPending} onClick={onClose}>Cancel</Button>
      </div>
      {contest.error && <p role="alert" className="text-destructive">{contest.error.message}</p>}
    </form>
  );
}

/** What an officer can do who sees it differently: correct one value, or contest the result. */
export function Disagree(props: Props) {
  const { check, caseId } = props;
  const mayReview = useCan('case', 'update', caseId);
  const [open, setOpen] = useState<'correct' | 'contest' | null>(null);
  const close = () => setOpen(null);
  if (!mayReview || check.sourcesReplaced) return null;
  if (open === 'correct') return <CorrectForm {...props} onClose={close} />;
  if (open === 'contest') return <ContestForm {...props} onClose={close} />;
  const mayContest = check.requirements.length > 0 && (check.correctionState === null || check.correctionState === 'COUNTS');
  return (
    <div className="flex flex-wrap gap-2">
      {check.basis === 'AS_READ' && readClaims(check).length > 0 && <Button size="sm" variant="outline" onClick={() => setOpen('correct')}>Correct a value</Button>}
      {mayContest && <Button size="sm" variant="outline" onClick={() => setOpen('contest')}>I do not agree</Button>}
    </div>
  );
}
