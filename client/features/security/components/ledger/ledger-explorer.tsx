"use client";

import React, { useMemo, useState } from 'react';
import { ExternalLink, Search, ShieldCheck } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useChainVerification, useEntryVerification, useLedgerHistory } from '../../api/ledger';
import { ChainStatus } from './chain-status';
import { MerkleProofDialog } from './merkle-proof-dialog';
import { VerificationBadge } from './verification-badge';
import { CategoryBadge, formatIST, recordName, truncateHash } from './ledger-utils';
import type { LedgerRow, ObjectCategory } from './types';

const FILTERS: { key: ObjectCategory; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'evidence', label: 'Evidence' },
  { key: 'checkpoint', label: 'Checkpoints' },
  { key: 'export', label: 'Exports' },
  { key: 'warrant', label: 'Warrants' },
];

export function LedgerExplorer() {
  const [category, setCategory] = useState<ObjectCategory>('all');
  const [search, setSearch] = useState('');
  const [proofRow, setProofRow] = useState<LedgerRow | null>(null);
  const history = useLedgerHistory();
  const { checks, verify } = useEntryVerification();
  const { chain, verifyChain } = useChainVerification();

  const rows = useMemo(() => history.data ?? [], [history.data]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(
      (row) =>
        (category === 'all' || row.category === category) &&
        (!q || [row.resourceId ?? '', row.resourceType, row.entryHash, row.payloadHash, String(row.seq)].some((v) => v.toLowerCase().includes(q))),
    );
  }, [rows, category, search]);

  const message = history.isLoading
    ? 'Reading the ledger...'
    : history.isError
      ? 'The ledger could not be read. Nothing is shown because nothing was received.'
      : rows.length === 0
        ? 'The ledger is empty. Entries appear when evidence is uploaded or a warrant is recorded.'
        : shown.length === 0
          ? 'No entries match the current filters.'
          : null;

  return (
    <div className="space-y-6">
      <ChainStatus
        chain={chain}
        newestSeq={rows[0]?.seq ?? null}
        onVerify={() => void verifyChain()}
        onRefresh={() => void history.refetch()}
        refreshing={history.isFetching}
      />

      <section className="space-y-3">
        <div>
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold">Entries</h2>
              <p className="text-xs text-muted-foreground">The newest 50.</p>
            </div>
            <div className="relative w-full lg:w-72">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Filter by ID, hash, seq, case..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 text-xs h-9"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 mt-3 pt-3 border-t">
            {FILTERS.map((filter) => (
              <Button
                key={filter.key}
                size="sm"
                variant={category === filter.key ? 'default' : 'secondary'}
                aria-pressed={category === filter.key}
                onClick={() => setCategory(filter.key)}
                className="h-7 text-xs"
              >
                {filter.label} ({filter.key === 'all' ? rows.length : rows.filter((r) => r.category === filter.key).length})
              </Button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto border-y border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">Seq</TableHead>
                <TableHead className="w-32">Category</TableHead>
                <TableHead>Record</TableHead>
                <TableHead>Entry / payload hash</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="w-32">Check</TableHead>
                <TableHead className="w-44 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {message ? (
                <TableRow>
                  <TableCell colSpan={7} role={history.isError ? 'alert' : undefined} className="py-10 text-center text-muted-foreground">
                    {message}
                  </TableCell>
                </TableRow>
              ) : (
                shown.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-xs font-bold">#{row.seq}</TableCell>
                    <TableCell>
                      <CategoryBadge category={row.category} />
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="font-medium">{recordName(row.resourceType)}</span>
                      <span className="block font-mono text-[11px] text-muted-foreground">{row.resourceId ?? '—'}</span>
                    </TableCell>
                    <TableCell className="font-mono text-[11px]">
                      <span title={row.entryHash}>{truncateHash(row.entryHash)}</span>
                      <span className="block text-muted-foreground" title={row.payloadHash}>{truncateHash(row.payloadHash)}</span>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{formatIST(row.createdAt)}</TableCell>
                    <TableCell>
                      <VerificationBadge check={checks[row.id]} />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button variant="outline" size="sm" onClick={() => setProofRow(row)} className="h-7 gap-1 text-xs">
                          <ExternalLink className="w-3 h-3" /> Proof
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={checks[row.id] === 'checking'}
                          onClick={() => void verify(row.id)}
                          className="h-7 gap-1 text-xs"
                        >
                          <ShieldCheck className="w-3 h-3" /> Verify
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </section>

      <MerkleProofDialog row={proofRow} check={proofRow ? checks[proofRow.id] : undefined} onClose={() => setProofRow(null)} onVerify={(id) => void verify(id)} />
    </div>
  );
}

export default LedgerExplorer;
