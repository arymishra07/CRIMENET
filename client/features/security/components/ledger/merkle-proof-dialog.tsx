'use client';

import React from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useLedgerProof } from '../../api/ledger';
import { formatIST } from './ledger-utils';
import { VerificationBadge } from './verification-badge';
import type { LedgerRow, Verification } from './types';

interface MerkleProofDialogProps {
  row: LedgerRow | null;
  check: Verification | undefined;
  onClose: () => void;
  onVerify: (id: string) => void;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground text-[11px]">{label}</dt>
      <dd className="font-mono text-[11px] break-all">{value}</dd>
    </div>
  );
}

export function MerkleProofDialog({ row, check, onClose, onVerify }: MerkleProofDialogProps) {
  const proof = useLedgerProof(row?.id ?? null);
  if (!row) return null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">Merkle Inclusion Proof</DialogTitle>
          <DialogDescription className="text-xs">
            Entry #{row.seq} &bull; {row.resourceType} {row.resourceId ?? ''} &bull; {formatIST(row.createdAt)}
          </DialogDescription>
        </DialogHeader>

        {proof.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" /> Reading the proof...
          </p>
        ) : proof.isError ? (
          <p role="alert" className="text-sm text-destructive">The proof could not be read from the ledger.</p>
        ) : !proof.data ? (
          <p className="text-sm">The ledger has no entry with this identifier.</p>
        ) : (
          <dl className="space-y-2">
            <Field label="Previous entry hash" value={proof.data.entry.prevHash} />
            <Field label="Entry hash" value={proof.data.entry.entryHash} />
            <Field label={`Signature (key ${proof.data.entry.signerKeyId})`} value={proof.data.entry.signature} />
            {proof.data.checkpointRoot ? (
              <>
                {(proof.data.merkleProof ?? []).map((hash, index) => (
                  <Field key={`${index}-${hash}`} label={`Sibling hash, level ${index + 1}`} value={hash} />
                ))}
                <Field label="Checkpoint root" value={proof.data.checkpointRoot} />
              </>
            ) : (
              <Field label="Checkpoint root" value="No checkpoint covers this entry yet." />
            )}
          </dl>
        )}

        <div className="flex items-center justify-between gap-3 border-t pt-3">
          <VerificationBadge check={check} />
          <Button size="sm" disabled={check === 'checking'} onClick={() => onVerify(row.id)} className="gap-1.5 text-xs">
            <ShieldCheck className="w-3.5 h-3.5" /> Verify this entry
          </Button>
        </div>
        {typeof check === 'object' && !check.valid && check.reason ? (
          <p role="alert" className="text-sm text-destructive">{check.reason}</p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
