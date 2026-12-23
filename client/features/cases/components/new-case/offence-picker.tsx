'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { type OffenceOption, useOffenceOptions } from '../../api/case-lookups';
import { sectionName } from '../../lib/format';
import { Note } from '../states';

const label = (section: OffenceOption) => `${sectionName(section.code, section.act)}: ${section.title}`;

export function OffencePicker({
  selected,
  onChange,
}: {
  selected: OffenceOption[];
  onChange: (next: OffenceOption[]) => void;
}) {
  const [search, setSearch] = useState('');
  const { data, error, isPending, refetch } = useOffenceOptions(search.trim());

  const toggle = (section: OffenceOption) =>
    onChange(
      selected.some((s) => s.id === section.id)
        ? selected.filter((s) => s.id !== section.id)
        : [...selected, section],
    );

  // Chosen sections stay listed even when the search no longer matches them.
  const rows = [...selected, ...(data ?? []).filter((d) => !selected.some((s) => s.id === d.id))];

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Offence sections (optional)</legend>
      <Input
        aria-label="Search offence sections"
        placeholder="Search by section number or title"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {isPending && <Note>Loading offence sections...</Note>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error.message}{' '}
          <button type="button" className="underline" onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      )}
      {data && rows.length === 0 && <Note>No offence section matches.</Note>}
      {rows.length > 0 && (
        <ul className="max-h-48 overflow-y-auto rounded-lg border p-2 text-sm">
          {rows.map((section) => (
            <li key={section.id}>
              <label className="flex items-start gap-2 py-1">
                <input
                  type="checkbox"
                  checked={selected.some((s) => s.id === section.id)}
                  onChange={() => toggle(section)}
                />
                <span>{label(section)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
