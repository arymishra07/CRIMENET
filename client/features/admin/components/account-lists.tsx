'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatIST } from '@/features/cases/lib/format';
import { roleName } from '@/lib/roles';
import { useSession } from '@/features/auth/lib/auth-client';
import { useAccountAction, useAccounts, useInvitationAction, useInvitations } from '../api/use-accounts';
import { AuthenticatorState, DemandAuthenticator } from './demand-authenticator';

const ROW = 'flex flex-wrap items-center justify-between gap-3 py-3';

export function AccountList() {
  const { data, isPending, error } = useAccounts();
  const act = useAccountAction();
  const ownId = (useSession().data?.user as { id?: string } | undefined)?.id;

  return (
    <section className="space-y-2" aria-labelledby="accounts-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="accounts-heading" className="text-lg font-semibold">Accounts</h2>
        <DemandAuthenticator />
      </div>
      {act.isError && <p role="alert" className="text-sm text-destructive">{act.error.message}</p>}
      {isPending ? (
        <p role="status" className="text-sm text-muted-foreground">Loading accounts...</p>
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">Accounts could not be loaded: {error.message}</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {data.data.map((account) => (
            <li key={account.id} className={ROW}>
              <div className="min-w-0">
                <p className="font-medium">
                  {account.name} <span className="text-sm font-normal text-muted-foreground">{account.email}</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {account.role ? roleName(account.role) : 'No role'}
                  {account.stationName ? `, ${account.stationName}` : ''}. Two-step verification {account.twoStepOn ? 'on' : 'off'}.{' '}
                  {account.openSessions === 0 ? 'Not signed in.' : `Signed in (${account.openSessions}).`}
                </p>
                {account.authenticator && <AuthenticatorState authenticator={account.authenticator} />}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {account.suspended && <Badge variant="destructive">Suspended</Badge>}
                {account.id === ownId ? (
                  <span className="text-xs text-muted-foreground">This is you</span>
                ) : (
                  <>
                    <Button variant="outline" size="sm" disabled={act.isPending || account.openSessions === 0}
                      onClick={() => act.mutate({ id: account.id, action: 'end-sessions' })}>
                      Sign out everywhere
                    </Button>
                    {account.twoStepOn && <DemandAuthenticator account={account} />}
                    {account.twoStepOn && (
                      <Button variant="outline" size="sm" disabled={act.isPending}
                        onClick={() => {
                          const reason = window.prompt(
                            `Reset two-step verification for ${account.name}? They are signed out and set it up again. ` +
                            'Write why, and how you checked it is them:',
                          );
                          if (reason) act.mutate({ id: account.id, action: 'reset-second-factor', reason });
                        }}>
                        Reset two-step
                      </Button>
                    )}
                    {account.suspended ? (
                      <Button variant="outline" size="sm" disabled={act.isPending}
                        onClick={() => act.mutate({ id: account.id, action: 'restore' })}>
                        Restore
                      </Button>
                    ) : (
                      <Button variant="destructive" size="sm" disabled={act.isPending}
                        onClick={() => {
                          if (window.confirm(`Suspend ${account.name}? They are signed out at once.`)) {
                            act.mutate({ id: account.id, action: 'suspend' });
                          }
                        }}>
                        Suspend
                      </Button>
                    )}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {data && data.total > data.data.length && (
        <p className="text-xs text-muted-foreground">Showing {data.data.length} of {data.total} accounts.</p>
      )}
    </section>
  );
}

/** Invitations nobody has used yet. A used one is an account, listed above. */
export function InvitationList() {
  const { data, isPending, error } = useInvitations();
  const act = useInvitationAction();
  const [openedAt] = useState(() => Date.now());
  const waiting = (data ?? []).filter((invitation) => invitation.status === 'PENDING');

  return (
    <section className="space-y-2" aria-labelledby="invitations-heading">
      <h2 id="invitations-heading" className="text-lg font-semibold">Invitations not yet used</h2>
      {act.isError && <p role="alert" className="text-sm text-destructive">{act.error.message}</p>}
      {isPending ? (
        <p role="status" className="text-sm text-muted-foreground">Loading invitations...</p>
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">Invitations could not be loaded: {error.message}</p>
      ) : waiting.length === 0 ? (
        <p className="text-sm text-muted-foreground">None are waiting.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {waiting.map((invitation) => (
            <li key={invitation.id} className={ROW}>
              <div className="min-w-0">
                <p className="font-medium">{invitation.email}</p>
                <p className="text-xs text-muted-foreground">
                  {roleName(invitation.role)}. {Date.parse(invitation.expiresAt) < openedAt ? 'Expired' : 'Expires'} {formatIST(invitation.expiresAt)}
                </p>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={act.isPending}
                  onClick={() => act.mutate({ id: invitation.id, action: 'resend' })}>
                  Extend
                </Button>
                <Button variant="destructive" size="sm" disabled={act.isPending}
                  onClick={() => act.mutate({ id: invitation.id, action: 'revoke' })}>
                  Withdraw
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
