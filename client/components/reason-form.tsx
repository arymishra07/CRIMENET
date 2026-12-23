'use client';

import { useId, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

/** The reason for a step that is written to the audit log, and the step itself. */
export function ReasonForm({ label, action, busy, error, ready = true, onSend, onCancel, children }: {
  label: string;
  action: string;
  busy: boolean;
  error?: Error | null;
  /** False while something else in the form is missing. */
  ready?: boolean;
  onSend: (reason: string) => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const field = useId();
  const [reason, setReason] = useState('');
  return (
    <form
      className="w-full space-y-2 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        onSend(reason.trim());
      }}
    >
      {children}
      <label htmlFor={field} className="font-medium">{label} (at least 10 letters)</label>
      <Textarea id={field} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
      {error && <p role="alert" className="text-destructive">{error.message}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!ready || reason.trim().length < 10 || busy}>{busy ? 'Sending...' : action}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
