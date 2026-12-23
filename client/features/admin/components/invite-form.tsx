'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { roleName } from '@/lib/roles';
import { useInvite, useStations } from '../api/use-accounts';

export const ROLES = ['INSPECTOR', 'SUPERVISOR', 'ANALYST', 'FORENSIC_EXPERT', 'ADMIN', 'AUDIT_LOGGER', 'STATION_HEAD', 'CYBER_SECURITY_HEAD', 'UPLOADER', 'PROSECUTOR'];
/** These work inside one police station, so the server requires it. */
const NEEDS_STATION = ['INSPECTOR', 'SUPERVISOR', 'STATION_HEAD', 'CYBER_SECURITY_HEAD', 'UPLOADER'];

export function InviteForm() {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('INSPECTOR');
  const [stationId, setStationId] = useState('');
  const stations = useStations();
  const invite = useInvite();

  const incomplete = !email.trim() || (NEEDS_STATION.includes(role) && !stationId);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        invite.mutate(
          { email: email.trim(), role, policeStationId: stationId || null },
          { onSuccess: () => setEmail('') },
        );
      }}
    >
      <h2 className="text-lg font-semibold">Invite someone</h2>
      <label className="block space-y-1 text-sm font-medium">
        Email address
        <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label className="block space-y-1 text-sm font-medium">
        Role
        <NativeSelect value={role} onChange={(event) => setRole(event.target.value)}>
          {ROLES.map((value) => (
            <NativeSelectOption key={value} value={value}>{roleName(value)}</NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      <label className="block space-y-1 text-sm font-medium">
        Police station{NEEDS_STATION.includes(role) ? '' : ' (optional)'}
        <NativeSelect value={stationId} onChange={(event) => setStationId(event.target.value)}>
          <NativeSelectOption value="">Choose a station...</NativeSelectOption>
          {(stations.data ?? []).map((station) => (
            <NativeSelectOption key={station.id} value={station.id}>{station.name}</NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      {stations.error && <p role="alert" className="text-sm text-destructive">Stations could not be loaded: {stations.error.message}</p>}
      <Button type="submit" disabled={incomplete || invite.isPending}>
        {invite.isPending ? 'Saving...' : 'Add invitation'}
      </Button>
      <p className="text-xs text-muted-foreground">No email is sent. Ask the person to sign in with this address.</p>
      {invite.isError && <p role="alert" className="text-sm text-destructive">{invite.error.message}</p>}
      {invite.isSuccess && <p role="status" className="text-sm text-verified">Invitation saved.</p>}
    </form>
  );
}
