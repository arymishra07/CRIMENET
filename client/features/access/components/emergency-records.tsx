'use client';

import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import type { EmergencyRecord, Verdict } from '../types';
import { at, caseName, inWords } from '../words';
import { ListState } from './list-state';

const VERDICTS: Verdict[] = ['LEGITIMATE', 'QUESTIONABLE', 'ESCALATE'];

function VerdictForm({ onSave, busy }: { onSave: (verdict: Verdict, reason: string) => void; busy: boolean }) {
  const [verdict, setVerdict] = useState<Verdict>('LEGITIMATE');
  const [reason, setReason] = useState('');
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(verdict, reason.trim());
      }}
    >
      <NativeSelect aria-label="Verdict" value={verdict} onChange={(e) => setVerdict(e.target.value as Verdict)}>
        {VERDICTS.map((value) => (
          <NativeSelectOption key={value} value={value}>{inWords(value)}</NativeSelectOption>
        ))}
      </NativeSelect>
      <Input className="w-64" aria-label="Reason for the verdict" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button type="submit" size="sm" disabled={busy || reason.trim().length < 5}>Record verdict</Button>
    </form>
  );
}

export function EmergencyRecords({
  query,
  busy,
  onReview,
}: {
  query: UseQueryResult<EmergencyRecord[]>;
  busy: boolean;
  /** Absent for readers who may see the record but not judge it. */
  onReview?: (id: string, verdict: Verdict, reason: string) => void;
}) {
  return (
    <ListState query={query} empty="Nobody has used emergency access.">
      {(records) => (
        <ul className="divide-y">
          {records.map((record) => (
            <li key={record.id} className="space-y-1 py-4 first:pt-0 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <h2 className="text-base font-semibold">
                  {record.officer.name}{record.officer.stationName ? `, ${record.officer.stationName}` : ''}
                </h2>
                {record.reviewVerdict ? (
                  <p>Verdict: {inWords(record.reviewVerdict).toLowerCase()}</p>
                ) : (
                  <p className={record.overdue ? 'font-semibold text-threat' : 'text-attention'}>
                    {record.overdue ? 'Review overdue' : 'Awaiting review'}
                  </p>
                )}
              </div>
              <p>
                {caseName(record.case)} ({inWords(record.case.classification).toLowerCase()}), from {at(record.createdAt)} to {at(record.expiresAt)}
              </p>
              <p className="text-muted-foreground">“{record.reason}”</p>
              {!record.reviewVerdict && onReview && (
                <VerdictForm busy={busy} onSave={(verdict, reason) => onReview(record.id, verdict, reason)} />
              )}
            </li>
          ))}
        </ul>
      )}
    </ListState>
  );
}
