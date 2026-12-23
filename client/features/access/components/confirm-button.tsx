'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

/** A step that cannot be taken back asks once more, in place. */
export function ConfirmButton({
  label,
  confirm,
  busy,
  onConfirm,
}: {
  label: string;
  confirm: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return <Button variant="outline" size="sm" onClick={() => setAsking(true)}>{label}</Button>;
  }
  return (
    <span className="inline-flex gap-2">
      <Button variant="destructive" size="sm" disabled={busy} onClick={onConfirm}>{confirm}</Button>
      <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>Keep it</Button>
    </span>
  );
}
