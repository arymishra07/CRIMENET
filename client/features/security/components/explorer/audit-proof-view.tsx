"use client";

import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { typedApiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';
import type { AuditLogEntry } from './types';

interface EntryCheck {
  contentMatches: boolean;
  linkMatches: boolean;
}

/** The server recomputes the hash from what the database holds; the browser cannot. */
async function checkEntry(seq: string): Promise<EntryCheck> {
  const result = await typedApiClient.GET('/api/audit/entries/{seq}/verify', {
    params: { path: { seq } },
    headers: INLINE_ERRORS,
  });
  return unwrap<EntryCheck>(result as ApiResult, (value) => typeof value.contentMatches === 'boolean');
}

function Hash({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 break-all font-mono text-xs select-all">{value || 'None recorded'}</p>
        {value && (
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={`Copy ${label.toLowerCase()}`}
            onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          </Button>
        )}
      </div>
    </div>
  );
}

export function AuditProofView({ entry }: { entry: AuditLogEntry }) {
  const check = useMutation({ mutationFn: () => checkEntry(String(entry.seq)) });
  const result = check.data;
  const sound = result?.contentMatches && result.linkMatches;

  return (
    <div className="space-y-4">
      <Hash label="Hash of the entry before" value={entry.prevHash ?? ''} />
      <Hash label="Hash of this entry" value={entry.entryHash} />
      <Button size="sm" disabled={check.isPending} onClick={() => check.mutate()}>
        {check.isPending ? 'Checking…' : 'Check this entry'}
      </Button>
      {result && (
        <div role="status" className={`border-l-2 pl-3 text-sm ${sound ? 'border-verified' : 'border-threat'}`}>
          {sound && <p>Unchanged. The entry matches its hash and follows the one before it.</p>}
          {!result.contentMatches && <p>This entry was changed after it was written.</p>}
          {!result.linkMatches && <p>The link to the entry before is broken: something was changed or removed.</p>}
        </div>
      )}
      {check.isError && (
        <p role="alert" className="border-l-2 border-threat pl-3 text-sm">
          Not checked: {check.error.message}
        </p>
      )}
    </div>
  );
}
