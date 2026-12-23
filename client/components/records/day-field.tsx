'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';

/**
 * A day as `2026-12-23`. While a year is typed the field gives 0002, 0020 and 0202 on the way to
 * 2026; those are not passed on, or the screen would ask for the days of a time without records.
 */
export function DayField({ label, value, disabled, onChange }: { label: string; value: string; disabled?: boolean; onChange: (day: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label className="grid gap-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <Input type="date" value={typed ?? value} disabled={disabled} className="w-40" onBlur={() => setTyped(null)}
        onChange={(event) => {
          const day = event.target.value;
          setTyped(day);
          if (!day || day >= '1900') onChange(day);
        }} />
    </label>
  );
}
