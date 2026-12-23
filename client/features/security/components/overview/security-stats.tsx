"use client";

import React from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuditStats, type AuditStats } from '@/features/security/api/use-audit-stats';

const SEVERITIES = [
  { key: 'critical', name: 'Critical', tone: 'text-destructive' },
  { key: 'high', name: 'High', tone: 'text-destructive' },
  { key: 'medium', name: 'Medium', tone: 'text-attention' },
  { key: 'low', name: 'Low', tone: 'text-foreground' },
] as const;

function hourLabel(hour: string): string {
  const date = new Date(hour);
  if (Number.isNaN(date.getTime())) return hour;
  return date.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
}

function roleName(role: string | null | undefined): string {
  if (!role) return 'Role not recorded';
  const words = role.replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function Fact({ label, value, note, tone = 'text-foreground' }: { label: string; value: number; note: string; tone?: string }) {
  return (
    <div className="py-3 md:px-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={`text-2xl font-semibold tabular-nums ${tone}`}>{value.toLocaleString('en-IN')}</dd>
      <dd className="text-xs text-muted-foreground">{note}</dd>
    </div>
  );
}

function Heading({ title, note }: { title: string; note: string }) {
  return (
    <div>
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

function Rows({ rows, empty }: { rows: { key: string; name: React.ReactNode; count: number; tone?: string }[]; empty: string }) {
  if (rows.length === 0) return <p className="border-t border-border py-3 text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y divide-border border-y border-border text-sm">
      {rows.map((row) => (
        <li key={row.key} className="flex items-center justify-between gap-3 py-2">
          <span className="min-w-0 truncate">{row.name}</span>
          <span className={`shrink-0 tabular-nums ${row.tone ?? ''}`}>{row.count.toLocaleString('en-IN')}</span>
        </li>
      ))}
    </ul>
  );
}

function HourlyChart({ hours }: { hours: AuditStats['eventsPerHour'] }) {
  const data = (hours ?? []).map((item) => ({ hour: hourLabel(String(item.hour)), count: item.count }));
  if (data.length === 0) {
    return <p className="border-t border-border py-3 text-sm text-muted-foreground">No entry was written in the last 24 hours.</p>;
  }
  return (
    <div className="h-40 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="hour" stroke="currentColor" fontSize={11} tickLine={false} axisLine={false} />
          <YAxis stroke="currentColor" fontSize={11} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip contentStyle={{ backgroundColor: 'var(--popover)', borderColor: 'var(--border)', color: 'var(--popover-foreground)', fontSize: '12px' }} />
          <Area type="monotone" dataKey="count" name="Entries" stroke="var(--primary)" strokeWidth={2} fill="var(--primary)" fillOpacity={0.12} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SecurityStats() {
  const { data: stats, isPending, error } = useAuditStats();

  if (isPending) return <p role="status" className="text-sm text-muted-foreground">Loading the figures...</p>;
  if (error || !stats) return <p role="alert" className="text-sm text-destructive">The figures could not be loaded. Nothing is shown because nothing was received.</p>;

  const allowed = stats.outcomes?.allowed ?? 0;
  const denied = stats.outcomes?.denied ?? 0;
  const breakGlass = stats.counters?.breakGlass ?? 0;
  const hits = stats.counters?.tripwireHits ?? 0;
  const tripwiresOn = stats.counters?.tripwiresEnabled ?? false;
  const openAlerts = SEVERITIES.reduce((sum, s) => sum + (stats.alerts?.[s.key] ?? 0), 0);

  return (
    <div className="space-y-8">
      <dl className="grid grid-cols-2 border-y border-border md:grid-cols-4 md:divide-x md:divide-border">
        <Fact label="Audit entries" value={allowed + denied} note={`${denied.toLocaleString('en-IN')} of them were refused`} />
        <Fact label="Open alerts" value={openAlerts} note="Waiting to be looked at" tone={openAlerts > 0 ? 'text-destructive' : undefined} />
        <Fact label="Emergency access open now" value={breakGlass} note="Break-glass grants still running" tone={breakGlass > 0 ? 'text-destructive' : undefined} />
        <Fact label="Tripwire hits" value={hits} note={tripwiresOn || hits > 0 ? 'Times a decoy record was opened' : 'Decoy records are switched off'} tone={hits > 0 ? 'text-attention' : undefined} />
      </dl>

      <section className="space-y-2">
        <Heading title="Entries per hour" note="Sign-ins, permission checks and data access over the last 24 hours (IST)." />
        <HourlyChart hours={stats.eventsPerHour} />
      </section>

      <div className="grid gap-8 md:grid-cols-3">
        <section className="space-y-2">
          <Heading title="Open alerts by severity" note="Not yet acknowledged or closed." />
          <Rows
            rows={SEVERITIES.map((s) => ({ key: s.key, name: s.name, count: stats.alerts?.[s.key] ?? 0, tone: stats.alerts?.[s.key] ? s.tone : 'text-muted-foreground' }))}
            empty="No alert is open."
          />
        </section>
        <section className="space-y-2">
          <Heading title="Busiest cases" note="Last 24 hours. Identifiers only." />
          <Rows
            rows={(stats.topAccessedCases ?? []).slice(0, 4).map((c) => ({ key: String(c.caseId), name: <span className="font-mono text-xs">{c.caseId}</span>, count: c.count }))}
            empty="No audit entry names a case."
          />
        </section>
        <section className="space-y-2">
          <Heading title="Most active accounts" note="Entries written in the last 24 hours." />
          <Rows
            rows={(stats.topActors ?? []).slice(0, 4).map((actor) => ({
              key: String(actor.userId),
              name: actor.name ? `${actor.name}, ${roleName(actor.role).toLowerCase()}` : `Account no longer exists (${actor.userId})`,
              count: actor.count,
            }))}
            empty="No account has an entry."
          />
        </section>
      </div>
    </div>
  );
}

export default SecurityStats;
