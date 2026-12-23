'use client';

import { Input } from '@/components/ui/input';
import type { Collection } from '../../api/file-times';

export interface CollectionInput { at: string; by: string; source: string }
export const NOTHING_STATED: CollectionInput = { at: '', by: '', source: '' };

/** Null when nothing was filled in. The time was typed as Indian time and says so. */
export function collectionOf({ at, by, source }: CollectionInput): Collection | null {
  const stated = {
    ...(at && { collectedAt: `${at}${at.length === 16 ? ':00' : ''}+05:30` }),
    ...(by.trim() && { collectedBy: by.trim() }),
    ...(source.trim() && { source: source.trim() }),
  };
  return Object.keys(stated).length > 0 ? stated : null;
}

/** When, by whom and from what a file was collected: the officer's own word, which nobody checks. */
export function CollectionFields({ value, onChange }: { value: CollectionInput; onChange: (value: CollectionInput) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="space-y-1 text-sm">
        <span>Collected at (IST)</span>
        <Input type="datetime-local" value={value.at} onChange={(e) => onChange({ ...value, at: e.target.value })} />
      </label>
      <label className="space-y-1 text-sm">
        <span>Collected by</span>
        <Input maxLength={300} value={value.by} onChange={(e) => onChange({ ...value, by: e.target.value })} />
      </label>
      <label className="space-y-1 text-sm">
        <span>From which device or person</span>
        <Input maxLength={300} value={value.source} onChange={(e) => onChange({ ...value, source: e.target.value })} />
      </label>
    </div>
  );
}
