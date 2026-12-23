'use client';

import { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { ReasonForm } from '@/components/reason-form';
import { Button } from '@/components/ui/button';
import { useCan } from '@/lib/hooks/use-can';
import { useShowName } from '../api/use-protection';
import { standingWords } from '../lib/protection';
import { ProtectionPanel } from './protection-panel';

/** Why a name is hidden, in one line. Nothing for a person nobody protects. */
export function ProtectionLine({ mark, hidden, shown, sameName }: {
  mark?: { sensitivity: string; under18: boolean } | null;
  hidden: boolean;
  /** This officer opened the name in this sign-in. */
  shown?: boolean;
  sameName?: boolean;
}) {
  if (!hidden && !shown) return null;
  const why = mark ? standingWords(mark) : sameName ? 'same name as a protected person of this case' : 'marked in another case';
  return (
    <p className="flex items-start gap-1.5 text-xs font-medium text-threat">
      <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span>Protected: {why}.{shown && ' You opened this name. It is hidden again when you sign out.'}</span>
    </p>
  );
}

function ShowName({ linkId, onDone }: { linkId: string; onDone: () => void }) {
  const show = useShowName(linkId);
  return (
    <ReasonForm
      label="Why do you need to see the name?"
      action="Show the name"
      busy={show.isPending}
      error={show.error}
      onSend={(reason) => show.mutate(reason, { onSuccess: onDone })}
      onCancel={onDone}
    >
      <p className="text-muted-foreground">You see the name until you sign out, nobody else does. The opening is kept with your name and your reason.</p>
    </ReasonForm>
  );
}

/** The two things an officer can do about the protection of one entry of a person in a case. */
export function PersonProtection({ linkId, caseId, who, hidden, withMark = true }: {
  linkId: string;
  caseId: string;
  /** For the names of the buttons, which stand once for every person. */
  who: string;
  hidden: boolean;
  /** False where only the name is to be opened. */
  withMark?: boolean;
}) {
  const [open, setOpen] = useState<'name' | 'mark' | null>(null);
  const maySee = useCan('person', 'viewSensitive', caseId);
  const toggle = (what: 'name' | 'mark') => setOpen(open === what ? null : what);
  if (!withMark && !(hidden && maySee)) return null;
  return (
    <div className="w-full space-y-3">
      <div className="flex flex-wrap gap-2">
        {hidden && maySee && (
          <Button type="button" size="sm" variant="outline" aria-expanded={open === 'name'} aria-label={`Show the name: ${who}`} onClick={() => toggle('name')}>Show the name</Button>
        )}
        {withMark && (
          <Button type="button" size="sm" variant="outline" aria-expanded={open === 'mark'} aria-label={`Protection: ${who}`} onClick={() => toggle('mark')}>Protection</Button>
        )}
      </div>
      {open === 'name' && hidden && <ShowName linkId={linkId} onDone={() => setOpen(null)} />}
      {open === 'mark' && <ProtectionPanel linkId={linkId} />}
    </div>
  );
}
