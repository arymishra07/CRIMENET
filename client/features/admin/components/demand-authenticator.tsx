'use client';

import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import type { AuthenticatorAge } from '@/features/auth/api/second-factor';
import { formatIST } from '@/features/cases/lib/format';
import { useDemandAuthenticator, useStations, type Account } from '../api/use-accounts';

const BADGE = { ok: null, due_soon: 'Authenticator due soon', overdue: 'Authenticator overdue', demanded: 'New authenticator asked for' };

export function AuthenticatorState({ authenticator }: { authenticator: AuthenticatorAge }) {
  const { setUpAt, setUpBefore, dueAt, state } = authenticator;
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>
        Authenticator set up {setUpAt ? formatIST(setUpAt) : `before ${formatIST(setUpBefore)}`}
        {state === 'demanded' ? '.' : `, change by ${formatIST(dueAt)}.`}
      </span>
      {BADGE[state] && <Badge variant="outline">{BADGE[state]}</Badge>}
    </p>
  );
}

/** For one account, or for a station chosen in the window. */
export function DemandAuthenticator({ account }: { account?: Account }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen} disablePointerDismissal>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        {account ? 'New authenticator' : 'New authenticators for a station'}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{account ? `Ask ${account.name} for a new authenticator` : 'Ask a station for new authenticators'}</DialogTitle>
          <DialogDescription>
            {account ? 'They change' : 'Every active account of the station, except yours, changes'} the authenticator app before going on.
            The present one works until then. This cannot be taken back.
          </DialogDescription>
        </DialogHeader>
        <DemandForm account={account} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function DemandForm({ account, onDone }: { account?: Account; onDone: () => void }) {
  const id = useId();
  const [stationId, setStationId] = useState('');
  const [reason, setReason] = useState('');
  const [signOutNow, setSignOutNow] = useState(false);
  const demand = useDemandAuthenticator();
  const incomplete = reason.trim().length < 10 || (!account && !stationId);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        demand.mutate(
          { ...(account ? { userId: account.id } : { policeStationId: stationId }), reason: reason.trim(), signOutNow },
          {
            onSuccess: ({ accounts, ownAccountLeftOut }) => {
              toast.success(
                `Asked ${accounts} ${accounts === 1 ? 'account' : 'accounts'} for a new authenticator.` +
                (ownAccountLeftOut ? ' Yours was left out: change it under Two-step verification.' : ''),
              );
              onDone();
            },
          },
        );
      }}
    >
      {!account && <StationChoice value={stationId} onChange={setStationId} />}
      <div className="space-y-1">
        <Label htmlFor={`${id}-reason`}>Reason (at least 10 characters)</Label>
        <Textarea id={`${id}-reason`} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
      </div>
      <fieldset className="space-y-2 text-sm">
        <legend className="font-medium">When</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name={`${id}-when`} checked={!signOutNow} onChange={() => setSignOutNow(false)} />
          At the next sign-in
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name={`${id}-when`} checked={signOutNow} onChange={() => setSignOutNow(true)} />
          Now: sign them out, unsaved work is lost
        </label>
      </fieldset>
      {demand.isError && <p role="alert" className="text-sm text-destructive">{demand.error.message}</p>}
      <Button type="submit" disabled={incomplete || demand.isPending}>
        {demand.isPending ? 'Sending...' : 'Ask for it'}
      </Button>
    </form>
  );
}

function StationChoice({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const stations = useStations();
  return (
    <>
      <label className="block space-y-1 text-sm font-medium">
        Police station
        <NativeSelect value={value} onChange={(event) => onChange(event.target.value)}>
          <NativeSelectOption value="">Choose a station...</NativeSelectOption>
          {(stations.data ?? []).map((station) => (
            <NativeSelectOption key={station.id} value={station.id}>{station.name}</NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      {stations.error && <p role="alert" className="text-sm text-destructive">Stations could not be loaded: {stations.error.message}</p>}
    </>
  );
}
