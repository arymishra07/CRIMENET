'use client';

import React, { useState } from 'react';
import { BookOpen, Plus, Search, Send } from 'lucide-react';
import { StatusPill, type StatusVariant } from '@/components/sentinel/core/status-pill';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAddJournalEntry, type JournalEntry, type JournalKind, type Listed } from '../../api/case-overview';
import { formatIST, humanise } from '../../lib/format';
import { Note, Panel } from '../states';

export interface CaseJournalProps {
  caseId: string;
  journal: Listed<JournalEntry>;
  canWrite: boolean;
}

const KINDS: JournalKind[] = ['NOTE', 'FINDING', 'DECISION', 'QUERY'];

const kindVariantMap: Record<JournalEntry['kind'], StatusVariant> = {
  DECISION: 'error',
  FINDING: 'success',
  NOTE: 'info',
  QUERY: 'warning',
  EXPORT: 'info',
};

export function CaseJournal({ caseId, journal, canWrite }: CaseJournalProps) {
  const [filterKind, setFilterKind] = useState<'ALL' | JournalKind>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newKind, setNewKind] = useState<JournalKind>('NOTE');
  const [newContent, setNewContent] = useState('');
  const [newRefs, setNewRefs] = useState('');
  const add = useAddJournalEntry(caseId);

  const handleCreateEntry = (event: React.FormEvent) => {
    event.preventDefault();
    const summary = newContent.trim();
    if (!summary) return;
    const refs = newRefs.split(',').map((r) => r.trim()).filter(Boolean);
    add.mutate(
      { kind: newKind, summary, refs },
      {
        onSuccess: () => {
          setNewContent('');
          setNewRefs('');
          setShowAddForm(false);
        },
      },
    );
  };

  const query = searchQuery.trim().toLowerCase();
  const entries = journal.items.filter(
    (entry) =>
      (filterKind === 'ALL' || entry.kind === filterKind) &&
      (!query ||
        [entry.summary, entry.authorName ?? '', ...entry.refs].some((text) => text.toLowerCase().includes(query))),
  );

  return (
    <Panel
      title="Case journal"
      icon={<BookOpen className="w-4 h-4 text-primary" />}
      meta={
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-muted-foreground">Entries: {journal.total}</span>
          {canWrite && (
            <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={() => setShowAddForm(!showAddForm)}>
              <Plus className="w-3.5 h-3.5" />
              <span>{showAddForm ? 'Cancel' : 'Add entry'}</span>
            </Button>
          )}
        </div>
      }
    >
      {canWrite && showAddForm && (
        <form onSubmit={handleCreateEntry} className="rounded-lg border border-primary/30 bg-primary/5 p-4 space-y-3">
          <label className="flex items-center gap-2 text-xs font-semibold text-foreground">
            Entry type
            <select
              value={newKind}
              onChange={(e) => setNewKind(e.target.value as JournalKind)}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs"
            >
              {KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {humanise(kind)}
                </option>
              ))}
            </select>
          </label>
          <Textarea
            aria-label="Entry text"
            placeholder="Record an observation, finding or decision..."
            rows={3}
            maxLength={5000}
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            className="text-xs bg-background"
            required
          />
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <Input
              aria-label="References"
              placeholder="References, comma separated (optional)"
              value={newRefs}
              onChange={(e) => setNewRefs(e.target.value)}
              className="text-xs bg-background h-8 sm:w-80 font-mono"
            />
            <Button type="submit" size="sm" disabled={add.isPending || !newContent.trim()} className="h-8 gap-1.5 text-xs">
              <Send className="w-3.5 h-3.5" />
              <span>{add.isPending ? 'Saving...' : 'Save entry'}</span>
            </Button>
          </div>
          {add.isError && (
            <p role="alert" className="text-xs text-destructive">
              Not saved: {add.error.message}
            </p>
          )}
        </form>
      )}

      {journal.items.length === 0 ? (
        <Note>No journal entry has been recorded for this case.</Note>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row items-center gap-2.5">
            <div className="relative flex-1 w-full">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                placeholder="Search entries, authors or references..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 h-8 text-xs bg-background"
              />
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto text-xs">
              {(['ALL', ...KINDS] as const).map((kind) => (
                <button
                  key={kind}
                  onClick={() => setFilterKind(kind)}
                  aria-pressed={filterKind === kind}
                  className={`px-2.5 py-1 rounded-md font-medium shrink-0 ${
                    filterKind === kind ? 'bg-primary text-primary-foreground' : 'bg-muted/60 text-muted-foreground'
                  }`}
                >
                  {humanise(kind)}
                </button>
              ))}
            </div>
          </div>

          {journal.total > journal.items.length && (
            <Note>
              Showing the latest {journal.items.length} of {journal.total}; search covers these only.
            </Note>
          )}
          {entries.length === 0 && <Note>No entry matches this search or filter.</Note>}

          <ul className="space-y-3">
            {entries.map((entry) => (
              <li key={entry.id} className="p-3.5 rounded-lg border border-border/60 bg-muted/20 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusPill status={kindVariantMap[entry.kind]} label={entry.kind} />
                    <span className="text-xs font-semibold text-foreground">{entry.authorName ?? 'Author not recorded'}</span>
                    {entry.authorRole && (
                      <span className="text-[11px] text-muted-foreground">({humanise(entry.authorRole)})</span>
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-muted-foreground">{formatIST(entry.createdAt)}</span>
                </div>
                <p className="text-xs sm:text-sm text-foreground/90 whitespace-pre-wrap">{entry.summary}</p>
                {entry.refs.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                    {entry.refs.map((ref, index) => (
                      <span key={`${ref}-${index}`} className="px-1.5 py-0.5 rounded bg-background border text-muted-foreground">
                        #{ref}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
