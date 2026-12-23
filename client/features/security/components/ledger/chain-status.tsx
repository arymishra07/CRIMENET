import React from 'react';
import { CircleDashed, GitCommit, Loader2, RefreshCw, ShieldAlert, ShieldCheck, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatIST } from './ledger-utils';
import type { ChainCheck } from './types';

interface ChainStatusProps {
  chain: ChainCheck | 'checking' | 'unavailable' | null;
  newestSeq: number | null;
  onVerify: () => void;
  onRefresh: () => void;
  refreshing: boolean;
}

function headline(chain: ChainStatusProps['chain']) {
  if (chain === null) return { icon: CircleDashed, tone: 'text-muted-foreground', text: 'Not checked yet' };
  if (chain === 'checking') return { icon: Loader2, tone: 'text-muted-foreground', text: 'Checking the chain...' };
  if (chain === 'unavailable') return { icon: WifiOff, tone: 'text-foreground', text: 'Could not check: the ledger did not answer' };
  return chain.intact
    ? { icon: ShieldCheck, tone: 'text-verified', text: `${chain.checkedCount} entries verified at ${formatIST(chain.checkedAt)}` }
    : { icon: ShieldAlert, tone: 'text-destructive', text: `Chain broken. ${chain.reason ?? ''}`.trim() };
}

export function ChainStatus({ chain, newestSeq, onVerify, onRefresh, refreshing }: ChainStatusProps) {
  const { icon: Icon, tone, text } = headline(chain);
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-base font-semibold">Ledger chain</h2>
          <p className="text-xs text-muted-foreground">
            Each entry is hashed, linked to the one before it and signed. Checking recomputes all three.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing} className="gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </Button>
          <Button size="sm" onClick={onVerify} disabled={chain === 'checking'} className="gap-1.5">
            <GitCommit className="h-3.5 w-3.5" /> Check the whole chain
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-sm">
        <p role="status" className={`flex items-center gap-2 font-medium ${tone}`}>
          <Icon className={`h-4 w-4 ${chain === 'checking' ? 'animate-spin' : ''}`} /> {text}
        </p>
        <p className="font-mono text-xs text-muted-foreground">{newestSeq === null ? 'No entries' : `Newest entry #${newestSeq}`}</p>
      </div>
    </section>
  );
}
