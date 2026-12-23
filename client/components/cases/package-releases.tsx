'use client';

import { useState } from 'react';
import { ReasonForm } from '@/components/reason-form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useReleases, useReleaseStep, type CaseReleases } from '@/features/cases/api/releases';
import { formatIST } from '@/features/cases/lib/format';
import { istToIso } from '@/features/cases/lib/new-case';
import { useCan } from '@/lib/hooks/use-can';

function Release({ caseId, release }: { caseId: string; release: CaseReleases['releases'][number] }) {
  const [withdrawing, setWithdrawing] = useState(false);
  const step = useReleaseStep(caseId);
  return (
    <li className="space-y-1">
      <p>
        Released to {release.releasedTo} by {release.releasedBy}, {release.open ? 'open until' : 'was open until'} {formatIST(release.until)}. Reason: &quot;{release.reason}&quot;
        {release.withdrawnBy && ` Withdrawn by ${release.withdrawnBy}: "${release.withdrawnReason}"`}
      </p>
      {release.open && !withdrawing && <Button size="sm" variant="outline" onClick={() => setWithdrawing(true)}>Withdraw the release to {release.releasedTo}</Button>}
      {withdrawing && (
        <ReasonForm
          label="Why the release is withdrawn" action="Withdraw this release" busy={step.isPending} error={step.error}
          onCancel={() => setWithdrawing(false)}
          onSend={(reason) => step.mutate({ releaseId: release.id, reason }, { onSuccess: () => setWithdrawing(false) })}
        />
      )}
    </li>
  );
}

/** Gives a finished package to one public prosecutor, by name and until a stated time. */
export function PackageReleases({ caseId, exportId }: { caseId: string; exportId: string }) {
  const allowed = useCan('packageRelease', 'write', caseId);
  const releases = useReleases(caseId, allowed);
  const step = useReleaseStep(caseId);
  const [open, setOpen] = useState(false);
  const [prosecutorId, setProsecutor] = useState('');
  const [until, setUntil] = useState('');
  if (!allowed) return null;
  if (releases.isError) return <p role="alert" className="text-destructive">Releases to prosecutors could not be loaded: {releases.error.message}</p>;
  const end = istToIso(until);
  const mine = (releases.data?.releases ?? []).filter((one) => one.exportId === exportId);
  return (
    <div className="space-y-2">
      {mine.length > 0 && <ul aria-label="Releases to prosecutors" className="space-y-2">{mine.map((release) => <Release key={release.id} caseId={caseId} release={release} />)}</ul>}
      {!open ? <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Release to a prosecutor</Button> : (
        <ReasonForm
          label="Why it is released" action="Release this package" busy={step.isPending} error={step.error} ready={Boolean(prosecutorId && end)}
          onCancel={() => setOpen(false)}
          onSend={(reason) => step.mutate({ exportId, prosecutorId, until: end!, reason }, { onSuccess: () => setOpen(false) })}
        >
          <p>The prosecutor can open this package after signing in, and nothing else of the case. It does not change afterwards.</p>
          <label className="block space-y-1 font-medium">
            Public prosecutor
            <NativeSelect value={prosecutorId} onChange={(event) => setProsecutor(event.target.value)}>
              <NativeSelectOption value="">{releases.data?.prosecutors.length === 0 ? 'No prosecutor has an account' : 'Choose a prosecutor...'}</NativeSelectOption>
              {(releases.data?.prosecutors ?? []).map(({ id, name }) => <NativeSelectOption key={id} value={id}>{name}</NativeSelectOption>)}
            </NativeSelect>
          </label>
          <label className="block space-y-1 font-medium">
            Open until (Indian time, 90 days at most)
            <Input type="datetime-local" value={until} onChange={(event) => setUntil(event.target.value)} />
          </label>
        </ReasonForm>
      )}
      {step.isSuccess && !open && <p role="status">{step.data}</p>}
    </div>
  );
}
