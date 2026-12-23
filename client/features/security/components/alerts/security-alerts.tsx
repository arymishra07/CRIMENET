'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { fetchAlerts, setAlertStatus, type SecurityAlert } from '../../api/security-alerts';

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

const words = (value: string) => {
  const text = value.replaceAll('_', ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const URGENT = ['CRITICAL', 'HIGH'];

function AlertRow({ alert, busy, onSet }: { alert: SecurityAlert; busy: boolean; onSet: (s: 'ACK' | 'CLOSED') => void }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-4 text-sm">
      <div className={`border-l-2 pl-3 ${URGENT.includes(alert.severity) ? 'border-threat' : 'border-attention'}`}>
        <p className="font-medium">
          {words(alert.kind)} · {words(alert.severity)}
        </p>
        <p>
          {alert.user ? alert.user.name : 'Raised by the system'}
          {alert.user?.role ? `, ${words(alert.user.role)}` : ''} · {when(alert.createdAt)} IST
        </p>
        {alert.facts.length > 0 && (
          <p className="break-all text-muted-foreground">
            {alert.facts.map((fact) => `${words(fact.name.replace(/([A-Z])/g, ' $1'))}: ${fact.value}`).join(' · ')}
          </p>
        )}
        {alert.handledBy && (
          <p className="text-muted-foreground">
            {alert.status === 'CLOSED' ? 'Closed' : 'Acknowledged'} by {alert.handledBy}
          </p>
        )}
      </div>
      {alert.status !== 'CLOSED' && (
        <div className="flex gap-2">
          {alert.status === 'OPEN' && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onSet('ACK')}>
              Acknowledge
            </Button>
          )}
          <Button size="sm" disabled={busy} onClick={() => onSet('CLOSED')}>
            Close
          </Button>
        </div>
      )}
    </li>
  );
}

/** Alerts raised by tripwires, limits, emergency access and the audit checks. */
export function SecurityAlerts() {
  const client = useQueryClient();
  const [show, setShow] = useState<'unresolved' | 'closed'>('unresolved');
  const alerts = useQuery({ queryKey: ['security-alerts', show], queryFn: () => fetchAlerts(show), retry: false });
  const change = useMutation({
    mutationFn: (input: { id: string; status: 'ACK' | 'CLOSED' }) => setAlertStatus(input.id, input.status),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['security-alerts'] }),
        client.invalidateQueries({ queryKey: ['audit-stats'] }),
      ]),
  });

  return (
    <section aria-label="Security alerts" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-sm text-muted-foreground">
          While an officer has an open alert, their requests for restricted files need a second approver.
        </p>
        <NativeSelect aria-label="Show" value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
          <NativeSelectOption value="unresolved">Open and acknowledged</NativeSelectOption>
          <NativeSelectOption value="closed">Closed</NativeSelectOption>
        </NativeSelect>
      </div>
      {change.isError && (
        <p role="alert" className="border-l-2 border-threat pl-3 text-sm">
          {change.error.message}
        </p>
      )}
      {alerts.isPending && <p role="status">Loading alerts…</p>}
      {alerts.isError && (
        <div role="alert" className="space-y-2 text-sm">
          <p>The alerts could not be loaded: {alerts.error.message}</p>
          <Button size="sm" variant="outline" onClick={() => void alerts.refetch()}>
            Try again
          </Button>
        </div>
      )}
      {alerts.data && alerts.data.length === 0 && (
        <p className="text-sm">{show === 'closed' ? 'No alert has been closed.' : 'No alert is waiting.'}</p>
      )}
      {alerts.data && alerts.data.length > 0 && (
        <ul className="divide-y">
          {alerts.data.map((alert) => (
            <AlertRow
              key={alert.id}
              alert={alert}
              busy={change.isPending}
              onSet={(status) => change.mutate({ id: alert.id, status })}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
