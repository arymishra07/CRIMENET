'use client';

import { FilePlus2, IndianRupee, MessageSquare, NotebookPen, PhoneCall, Scale, type LucideIcon } from 'lucide-react';
import { SourceLink } from '@/components/record-source';
import { Button } from '@/components/ui/button';
import { istClock } from '@/lib/ist';
import type { TimelineEvent, TimelineEventType } from '../types';

const KINDS: Record<TimelineEventType, { name: string; icon: LucideIcon }> = {
  call: { name: 'Call', icon: PhoneCall },
  message: { name: 'Message', icon: MessageSquare },
  transaction: { name: 'Transfer', icon: IndianRupee },
  evidence_upload: { name: 'File added', icon: FilePlus2 },
  note: { name: 'Journal', icon: NotebookPen },
  decision: { name: 'Decision', icon: Scale },
};

/** One event in one line of the list: when, what, and the file it stands in. */
export function TimelineEventCard({ event, onOpenFile, onAround }: {
  event: TimelineEvent;
  onOpenFile: (evidenceId: string) => void;
  /** Half an hour before and after it. Not offered where that is what is shown already. */
  onAround?: (event: TimelineEvent) => void;
}) {
  const { name, icon: Icon } = KINDS[event.type] ?? KINDS.note;
  const { provenance } = event;
  return (
    <li className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-3 px-3 py-2.5 sm:grid-cols-[3.25rem_minmax(0,1fr)_auto]">
      <time dateTime={event.timestamp} className="text-sm leading-5 tabular-nums">{event.dateOnly ? <span className="text-xs text-muted-foreground">No time given</span> : istClock(event.timestamp)}</time>
      <div className="min-w-0">
        <p className="flex items-start gap-2 text-sm font-medium leading-5">
          <Icon aria-label={name} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 break-words">{event.title}</span>
        </p>
        {event.summary && <p className="text-sm text-muted-foreground">{event.summary}</p>}
        {provenance && (
          <p className="flex flex-wrap items-baseline gap-x-1 text-xs text-muted-foreground">
            From <SourceLink source={{ evidenceId: provenance.sourceId, fileName: provenance.sourceTitle, row: provenance.row ?? null }} onOpen={onOpenFile} />
          </p>
        )}
      </div>
      {onAround && !event.dateOnly && (
        <Button variant="ghost" size="xs" className="col-start-2 justify-self-start sm:col-start-3" onClick={() => onAround(event)}>30 minutes around it</Button>
      )}
    </li>
  );
}
