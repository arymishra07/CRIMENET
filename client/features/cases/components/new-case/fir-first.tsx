'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useGiveFir, useTakeBackFir, useWaitingFir, useWaitingFirs, type WaitingFir } from '@/features/evidence/api/fir';
import { ErrorState, LoadingState } from '../states';
import type { CaseDraft } from './fir-draft';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const at = (time: string) => when.format(new Date(time));

function Waiting({ fir, onUse }: { fir: WaitingFir; onUse: (id: string) => void }) {
  const takeBack = useTakeBackFir();
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1">
        <span className="break-all font-medium">{fir.fileName}</span>, on record since {at(fir.uploadedAt)}. Removed at {at(fir.expiresAt)} if no case is registered with it.
      </span>
      <Button size="sm" onClick={() => onUse(fir.id)}>Use for this case</Button>
      <Button size="sm" variant="outline" disabled={takeBack.isPending} onClick={() => takeBack.mutate(fir.id)}>{takeBack.isPending ? 'Removing...' : 'Remove'}</Button>
      {takeBack.error && <p role="alert" className="w-full text-destructive">{takeBack.error.message}</p>}
    </li>
  );
}

/** The FIR can be given before the case exists. It is on record from that moment, not from the moment of the case. */
export function GiveFirFirst({ onGiven }: { onGiven: (id: string) => void }) {
  const give = useGiveFir();
  const waiting = useWaitingFirs();
  return (
    <section aria-label="Start with the FIR" className="space-y-3 rounded-lg border p-3 text-sm">
      <div>
        <h2 className="font-semibold">Start with the FIR</h2>
        <p className="text-muted-foreground">
          Give the FIR first and its values fill the form in, for you to check. You can also go on without it: type the FIR number below and add the file to the case later.
        </p>
      </div>
      <label className="block space-y-1">
        <span className="font-medium">FIR file (PDF or a photograph)</span>
        <Input
          type="file"
          disabled={give.isPending}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) give.mutate(file, { onSuccess: ({ id }) => onGiven(id) });
          }}
        />
      </label>
      <p className="text-xs text-muted-foreground">The file is scanned, hashed and put on record at once. The form starts again with what is read from it.</p>
      {give.isPending && <p role="status">Uploading and scanning the FIR...</p>}
      {give.error && <p role="alert" className="text-destructive">{give.error.message}</p>}
      {waiting.isError && (
        <p className="text-destructive">
          It could not be loaded whether an FIR of yours is waiting. <button type="button" className="underline" onClick={() => void waiting.refetch()}>Try again</button>
        </p>
      )}
      {waiting.data && waiting.data.length > 0 && (
        <div className="space-y-2 border-t pt-2">
          <p className="font-medium">Given earlier, no case yet</p>
          <ul className="space-y-2">{waiting.data.map((fir) => <Waiting key={fir.id} fir={fir} onUse={onGiven} />)}</ul>
        </div>
      )}
    </section>
  );
}

export interface GivenFir { intakeId: string; filledInByHand: boolean }

const BY_HAND: Record<WaitingFir['readState'], string> = {
  WAITING: 'You chose to fill in the form yourself.',
  READ: 'No values were found in it that fit this form. Fill in the form yourself.',
  ERROR: 'It could not be read. Fill in the form yourself.',
  LOCKED: 'It was not read, because no virus scan has cleared it. Fill in the form yourself.',
};

/** Waits for the reading of the FIR, then shows the form: filled in from it, or empty with the reason why. */
export function FormFromGivenFir({ id, byHand, onByHand, onOther, form }: {
  id: string;
  byHand: boolean;
  onByHand: () => void;
  onOther: () => void;
  form: (given: GivenFir, draft?: CaseDraft) => ReactNode;
}) {
  const intake = useWaitingFir(id);
  if (intake.isPending) return <LoadingState label="Opening the FIR..." />;
  if (!intake.data) {
    return (
      <div className="space-y-2">
        <ErrorState title="The FIR could not be opened" message={intake.error?.message} onRetry={() => void intake.refetch()} />
        <Button size="sm" variant="outline" onClick={onOther}>Go on without this FIR</Button>
      </div>
    );
  }
  const fir = intake.data;
  const fields = fir.textCheck?.fir;
  const reading = fir.readState === 'WAITING' && !byHand;
  const draft = fields && !byHand ? { fileId: id, fileName: fir.fileName, fir: fields, waiting: true } : undefined;
  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-lg border p-3 text-sm">
        <p>
          FIR of this case: <span className="break-all font-medium">{fir.fileName}</span>, on record since {at(fir.uploadedAt)}. It is removed at {at(fir.expiresAt)} if no case is registered with it.
        </p>
        {!reading && !draft && <p>{byHand ? BY_HAND.WAITING : BY_HAND[fir.readState]}</p>}
        {reading && <p role="status">Reading the FIR...</p>}
        <div className="flex flex-wrap gap-2">
          {(reading || draft) && <Button size="sm" variant="outline" onClick={onByHand}>Fill in the form yourself</Button>}
          <Button size="sm" variant="outline" onClick={onOther}>Go on without this FIR</Button>
        </div>
      </div>
      {!reading && form({ intakeId: id, filledInByHand: !draft }, draft)}
    </div>
  );
}
