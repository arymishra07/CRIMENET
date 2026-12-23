'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { formatIST, sectionName } from '@/features/cases/lib/format';
import { useMark, useProtection } from '../api/use-protection';
import { KINDS, standingWords, takesAway, type Kind, type Protection } from '../lib/protection';

const sectionsOf = (codes: string[]) => codes.map((code) => sectionName(code)).join(', ');

/** Every decision about this person in this case, newest first. */
function History({ steps }: { steps: Protection['history'] }) {
  if (steps.length === 0) return <p className="text-muted-foreground">Nobody has marked this person in this case.</p>;
  return (
    <ol aria-label="Decisions so far" className="divide-y rounded-lg border">
      {steps.map((step) => (
        <li key={step.id} className="space-y-0.5 p-3">
          <p className="font-medium">{standingWords(step.from)} → {standingWords(step.to)}</p>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            {formatIST(step.at)}, {step.origin === 'PROGRAM' ? `set by the program because of section ${sectionsOf(step.sections)}` : `by ${step.by ?? 'an officer'}`}
          </p>
          {step.reason && <p className="break-words">Reason: {step.reason}</p>}
        </li>
      ))}
    </ol>
  );
}

function MarkForm({ standing, linkId }: { standing: Protection; linkId: string }) {
  const id = useId();
  const mark = useMark(linkId);
  const [kind, setKind] = useState<Kind>(standing.sensitivity);
  const [under18, setUnder18] = useState(standing.under18);
  const [reason, setReason] = useState('');

  const chosen = { sensitivity: kind, under18 };
  const changed = kind !== standing.sensitivity || under18 !== standing.under18;
  const lowers = takesAway(standing, chosen);
  const ready = changed && (!lowers || (standing.mayTakeAway && reason.trim().length >= 10));

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        mark.mutate({ ...chosen, version: standing.version, ...(lowers && { reason: reason.trim() }) });
      }}
    >
      <fieldset className="space-y-1">
        <legend className="font-medium">Why must this name not be seen?</legend>
        {KINDS.map((one) => (
          <label key={one.kind} className="flex items-start gap-2 py-1">
            <input type="radio" className="mt-1" name={`${id}-kind`} checked={kind === one.kind} onChange={() => setKind(one.kind)} />
            <span>{one.words}</span>
          </label>
        ))}
      </fieldset>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={under18} onChange={() => setUnder18(!under18)} />
        <span>Under 18. This is about the person, so it hides the name in every case.</span>
      </label>
      {lowers && (standing.mayTakeAway ? (
        <div className="space-y-1">
          <label htmlFor={`${id}-reason`} className="font-medium">Why is the protection taken away or changed? (at least 10 letters)</label>
          <Textarea id={`${id}-reason`} value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} />
          <p className="text-[13px] leading-[18px] text-muted-foreground">The reason is kept with your name. You may be asked for a new code from your authenticator app.</p>
        </div>
      ) : (
        <p role="alert" className="text-attention">Only an officer who may see protected names can take protection away.</p>
      ))}
      {mark.error && <p role="alert" className="text-destructive">{mark.error.message}</p>}
      <Button type="submit" size="sm" disabled={!ready || mark.isPending}>{mark.isPending ? 'Saving...' : 'Save'}</Button>
    </form>
  );
}

/** What protects a person in one case, how that came about, and the form to change it. */
export function ProtectionPanel({ linkId }: { linkId: string }) {
  const { data, error, isPending, refetch } = useProtection(linkId);
  if (isPending) return <p role="status" className="text-sm text-muted-foreground">Loading the protection...</p>;
  if (!data) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {error?.message}{' '}
        <button type="button" className="underline" onClick={() => void refetch()}>Try again</button>
      </p>
    );
  }
  return (
    <section aria-label="Protection of this person" className="max-w-[75ch] space-y-4 rounded-lg border bg-background p-4 text-sm">
      <div className="space-y-2">
        <p role="status">In this case: <strong className="font-semibold">{standingWords(data)}</strong></p>
        {data.sameName && <p>Nobody has marked this entry. It is hidden because a protected person of this case has the same name.</p>}
        {data.elsewhere && <p>Another case hides this person as well. That stays, whatever you decide here.</p>}
        {data.sections.length > 0 && <p>This case has a section on a sexual offence: {sectionsOf(data.sections)}. The program marks its victims by itself.</p>}
      </div>
      {data.mayChange
        ? <MarkForm key={data.version} standing={data} linkId={linkId} />
        : <p className="text-muted-foreground">Only an officer who may change this case can change the mark.</p>}
      <div className="space-y-1 text-[13px] leading-[18px] text-muted-foreground">
        <p>
          A mark hides the name, other names, date of birth, phone numbers, accounts and vehicles of this person from everybody, from you as well: on the screens, in the
          link chart, in answers and in packages. An officer with the right can open the name again, with a reason. All parts of the person in this case get the same mark.
        </p>
        <p>
          It does not change the papers: a page still shows the name to whoever may open it. In texts, other spellings of the name are looked for, but one can be missed.
        </p>
      </div>
      <History steps={data.history} />
    </section>
  );
}
