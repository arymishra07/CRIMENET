'use client';

import { useState } from 'react';
import { ReasonForm } from '@/components/reason-form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AuthenticatorState } from '@/features/admin/components/demand-authenticator';
import { ErrorState, LoadingState, Note, Panel } from '@/features/cases/components/states';
import { formatIST } from '@/features/cases/lib/format';
import { useCan } from '@/lib/hooks/use-can';
import { roleName } from '@/lib/roles';
import { useStationAccounts, useStationStep, type StationAccount } from '../api/station';

type Asking = 'demand-authenticator' | 'block' | 'lift-block';
const FORMS: Record<Asking, { label: string; action: string }> = {
  'demand-authenticator': { label: 'Why a new authenticator is needed', action: 'Ask for it' },
  block: { label: 'Why the account has to be blocked now', action: 'Block and sign out' },
  'lift-block': { label: 'Why the block can be lifted', action: 'Lift the block' },
};

function Account({ account }: { account: StationAccount }) {
  const manage = useCan('signInSecurity', 'manage');
  const mayBlock = useCan('signInSecurity', 'block');
  const mayLift = useCan('signInSecurity', 'liftBlock');
  const [asking, setAsking] = useState<Asking | null>(null);
  const [signOutNow, setSignOutNow] = useState(false);
  const step = useStationStep();
  const { id, name, block } = account;
  return (
    <li aria-label={name} className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{name}</p>
          <p className="text-xs text-muted-foreground">
            {roleName(account.role)}. Two-step verification {account.twoStepOn ? 'on' : 'off'}.{' '}
            {account.openSessions === 0 ? 'Not signed in.' : `Signed in (${account.openSessions}).`}
          </p>
          {account.authenticator && <AuthenticatorState authenticator={account.authenticator} />}
          {block && <p className="text-destructive">Blocked by {block.blockedBy}, {formatIST(block.blockedAt)}: {block.reason}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {account.suspended && <Badge variant="destructive">{block ? 'Blocked' : 'Suspended by an administrator'}</Badge>}
          {account.isYou ? <span className="text-xs text-muted-foreground">This is you</span> : !asking && (
            <>
              {manage && <Button size="sm" variant="outline" disabled={step.isPending || account.openSessions === 0} onClick={() => step.mutate({ path: 'sign-in/{id}/end-sessions', id })}>Sign out everywhere</Button>}
              {manage && account.twoStepOn && <Button size="sm" variant="outline" onClick={() => setAsking('demand-authenticator')}>New authenticator</Button>}
              {mayBlock && !account.suspended && <Button size="sm" variant="destructive" onClick={() => setAsking('block')}>Block</Button>}
              {mayLift && block && <Button size="sm" variant="outline" onClick={() => setAsking('lift-block')}>Lift the block</Button>}
            </>
          )}
        </div>
      </div>
      {asking && (
        <ReasonForm
          {...FORMS[asking]}
          busy={step.isPending}
          onCancel={() => setAsking(null)}
          onSend={(reason) => step.mutate(
            { path: `sign-in/{id}/${asking}`, id, body: { reason, ...(asking === 'demand-authenticator' && { signOutNow }) } },
            { onSuccess: () => setAsking(null) },
          )}
        >
          {asking === 'demand-authenticator' && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={signOutNow} onChange={(event) => setSignOutNow(event.target.checked)} />
              Sign them out now. Otherwise it is asked for at the next sign-in.
            </label>
          )}
          {asking === 'block' && <p>For an emergency. {name} is signed out at once and cannot sign in until the station head or an administrator lifts the block.</p>}
        </ReasonForm>
      )}
      {step.isError && <p role="alert" className="text-destructive">{step.error.message}</p>}
      {step.isSuccess && !asking && <p role="status" className="text-verified">{step.data}</p>}
    </li>
  );
}

/** Who can sign in at the station. Shows no case, and changes no designation. */
export function SignInAccounts() {
  const accounts = useStationAccounts();
  return (
    <Panel title="Sign-in security">
      {accounts.isPending ? <LoadingState label="Loading the accounts..." /> : accounts.isError ? (
        <ErrorState title="The accounts could not be loaded" message={accounts.error.message} onRetry={() => void accounts.refetch()} />
      ) : accounts.data.length === 0 ? <Note>Your station has no accounts.</Note> : (
        <ul className="divide-y">{accounts.data.map((account) => <Account key={account.id} account={account} />)}</ul>
      )}
    </Panel>
  );
}
