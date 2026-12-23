"use client";

import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleDashed, RefreshCw, ShieldAlert, ShieldCheck, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuditStats } from '@/features/security/api/use-audit-stats';
import { apiClient } from '@/lib/api/client';

interface AuditCheck {
  status: 'valid' | 'invalid' | 'empty';
  checkedCount: number;
  invalidCount?: number;
  failures?: { seq: number; type: string }[];
  checkedAt: string;
  /** The daily records on the ledger, compared with what the database holds now. */
  anchored?: { available: boolean; checked: number; mismatched: string[] };
}

function anchoredNote(anchored: AuditCheck['anchored']): string | null {
  if (!anchored) return null;
  if (!anchored.available) return 'The ledger did not answer, so the daily records on it were not compared.';
  if (anchored.checked === 0) return 'No daily record has been put on the ledger yet.';
  if (anchored.mismatched.length === 0) return `Matches all ${anchored.checked} daily records on the ledger.`;
  return `Entries ${anchored.mismatched.join(', ')} no longer match what was put on the ledger.`;
}

function formatIST(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return `${new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' }).format(date)} IST`;
}

async function runCheck(): Promise<AuditCheck> {
  const res = (await apiClient.GET('/api/audit/verify')) as { data?: { data?: AuditCheck }; error?: unknown };
  const check = res.data?.data;
  if (res.error || !check || !['valid', 'invalid', 'empty'].includes(check.status)) throw new Error('No answer');
  return check;
}

function describe(check: Omit<AuditCheck, 'failures'> | null, failed: boolean) {
  if (failed) return { icon: WifiOff, tone: 'text-foreground', title: 'Could not check', detail: 'The server did not answer, so nothing was verified.' };
  if (!check) return { icon: CircleDashed, tone: 'text-muted-foreground', title: 'Not checked yet', detail: 'Run a check to recompute every hash in the audit log.' };
  const when = formatIST(check.checkedAt);
  if (check.status === 'empty') return { icon: CircleDashed, tone: 'text-muted-foreground', title: 'The audit log is empty', detail: `Checked ${when}.` };
  return check.status === 'valid'
    ? { icon: ShieldCheck, tone: 'text-verified', title: 'Chain intact', detail: `${check.checkedCount} entries recomputed ${when}.` }
    : { icon: ShieldAlert, tone: 'text-destructive', title: 'Chain broken', detail: `${check.checkedCount} entries recomputed ${when}.` };
}

export function ChainIntegrityCard() {
  const stats = useAuditStats();
  const queryClient = useQueryClient();
  const verify = useMutation({
    mutationFn: runCheck,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['audit-stats'] }),
  });

  const integrity = stats.data?.chainIntegrity;
  const check = verify.data ?? integrity?.lastCheck ?? null;
  const { icon: Icon, tone, title, detail } = describe(check, verify.isError);
  const failures = verify.data?.failures ?? [];
  const ledger = verify.isError ? null : anchoredNote(verify.data?.anchored);
  const ledgerDiffers = (verify.data?.anchored?.mismatched.length ?? 0) > 0;

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="status" className="flex items-start gap-3">
          <Icon className={`h-6 w-6 shrink-0 ${tone}`} />
          <div>
            <p className={`text-lg font-semibold ${tone}`}>{title}</p>
            <p className="text-xs text-muted-foreground">{detail}</p>
          </div>
        </div>
        <Button onClick={() => verify.mutate()} disabled={verify.isPending} className="gap-2">
          <RefreshCw className={`h-4 w-4 ${verify.isPending ? 'animate-spin' : ''}`} />
          {verify.isPending ? 'Checking...' : 'Check the audit log now'}
        </Button>
      </div>
      {failures.length > 0 ? (
        <ul className="space-y-0.5 font-mono text-xs text-destructive">
          {failures.slice(0, 5).map((f) => (
            <li key={`${f.seq}-${f.type}`}>
              Entry #{f.seq}: {f.type === 'link' ? 'does not follow the entry before it' : 'content does not match its hash'}
            </li>
          ))}
        </ul>
      ) : null}
      {ledger ? <p className={`text-xs ${ledgerDiffers ? 'text-destructive' : 'text-muted-foreground'}`}>{ledger}</p> : null}
      <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <p>Each entry carries a SHA-256 hash of itself and of the one before it.</p>
        <p>{stats.isError ? 'The newest sequence number could not be read.' : `Newest entry: ${integrity ? `#${integrity.latestSeq}` : '—'}`}</p>
      </div>
    </section>
  );
}

export default ChainIntegrityCard;
