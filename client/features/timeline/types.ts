/** What the server sends for one case: server/src/timeline/case-timeline.service.ts and case-days.service.ts. */

export type TimelineEventType = 'call' | 'message' | 'transaction' | 'evidence_upload' | 'note' | 'decision';

export interface TimelineProvenance {
  sourceType: string;
  sourceId: string;
  sourceTitle: string;
  /** When the file was added. */
  recordedAt: string;
  /** The line of the file. Null: the import did not write it down. */
  row?: number | null;
}

export interface TimelineEvent {
  id: string;
  caseId: string;
  type: TimelineEventType;
  title: string;
  summary?: string;
  timestamp: string;
  /** The statement gives the day and no time. */
  dateOnly?: boolean;
  provenance?: TimelineProvenance;
}

/** A kind of record of which only the newest were sent. */
export interface TimelineCut {
  kind: 'file' | 'call' | 'transfer' | 'journal';
  shown: number;
  total: number;
  from: string;
}

export interface CaseDay {
  /** 2012-07-10, a day in India */
  day: string;
  call: number;
  message: number;
  transaction: number;
  journal: number;
}

export interface CaseTimeline {
  events: TimelineEvent[];
  cut: TimelineCut[];
  /** Only with the whole case, not with a window of it. */
  days?: CaseDay[];
  files?: { count: number; first: string; last: string } | null;
}

/** `to` is the first moment that is no longer part of it. */
export interface TimelineWindow {
  from: Date;
  to: Date;
}
