'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { AnswerSource, ChatMessage } from '../types';

// C: a passage of a file. G: a link on the case chart.
const CITATION = /(\[\s*[CG]\d+(?:\s*,\s*[CG]\d+)*\s*\])/g;

function checkNote(score: number | null | undefined): string | null {
  if (score === null) return 'This answer could not be checked against its sources. Read them before relying on it.';
  if (score !== undefined && score < 1) return 'The check could not confirm every statement from the sources. Read them before relying on it.';
  return null;
}

/** An answer with its citations; each one opens the passage it rests on. */
export function Answer({ message, onOpenFile }: { message: ChatMessage; onOpenFile: (evidenceFileId: string, page: number | null) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const sources = message.sources ?? [];
  const known = new Set(sources.map((s) => s.label));
  const note = checkNote(message.groundednessScore);
  const toggle = (label: string) => setOpen((current) => (current === label ? null : label));

  return (
    <div className="max-w-full space-y-3">
      <p className="whitespace-pre-wrap break-words text-sm leading-6">
        {message.content.split(CITATION).map((part, i) => {
          if (i % 2 === 0) return <span key={i}>{part}</span>;
          return (part.match(/[CG]\d+/g) ?? []).map((label) =>
            known.has(label) ? (
              <button
                key={`${i}-${label}`}
                type="button"
                onClick={() => toggle(label)}
                aria-label={`Show source ${label}`}
                className="mx-0.5 rounded border border-primary/40 px-1 font-mono text-xs text-primary hover:bg-primary/10"
              >
                {label}
              </button>
            ) : (
              <span key={`${i}-${label}`}>[{label}]</span>
            ),
          );
        })}
      </p>

      {note && <p className="border-l-2 border-attention pl-2 text-xs">{note}</p>}

      {sources.length > 0 && (
        <ul className="divide-y rounded-md border text-xs">
          {sources.map((source) => (
            <Source key={source.label} source={source} open={open === source.label} onToggle={() => toggle(source.label)} onOpenFile={onOpenFile} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Source({
  source,
  open,
  onToggle,
  onOpenFile,
}: {
  source: AnswerSource;
  open: boolean;
  onToggle: () => void;
  onOpenFile: (evidenceFileId: string, page: number | null) => void;
}) {
  const fileId = source.evidenceFileId;
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full items-baseline gap-2 px-2 py-1.5 text-left hover:bg-muted">
        <span className="font-mono text-primary">{source.label}</span>
        <span className="min-w-0 flex-1 truncate">{source.fileName ?? (source.label.startsWith('G') ? 'Case chart' : 'Case record')}</span>
        {source.fir && <span className="rounded border border-attention px-1">{source.fir}</span>}
        {source.page !== null && <span className="text-muted-foreground">page {source.page}</span>}
      </button>
      {open && (
        <div className="space-y-2 px-2 pb-2">
          <blockquote className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words border-l-2 pl-2 text-muted-foreground">{source.text}</blockquote>
          {fileId && (
            <Button size="sm" variant="outline" onClick={() => onOpenFile(fileId, source.page)}>
              Open file
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
