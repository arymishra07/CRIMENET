/** Times for which records are missing or were read late. Written by the recorder, read by the report. */
import type { NewRecord, RecordSource } from './record-chain.js';

/** No sign of life for this long, and something is wrong. */
export const SILENT_AFTER_MS = 180_000;

/**
 * SILENT: the source wrote nothing although it was asked to. LOST: a log got shorter, was rewritten or is gone.
 * RESTARTED: the store or the database started anew. PROTECTION_OFF, PROTECTION_CHANGED: triggers were off or replaced.
 * AWAY: the recorder is not running now. LATE: it was away, and read everything afterwards.
 * NOT_SET_UP: nothing was recorded yet at that time.
 */
export type GapReason = 'SILENT' | 'LOST' | 'RESTARTED' | 'PROTECTION_OFF' | 'PROTECTION_CHANGED' | 'AWAY' | 'LATE' | 'NOT_SET_UP';

export interface Gap { source: RecordSource; from: Date; to: Date; how: GapReason }

export const gapRecord = (gap: Gap, more: Record<string, unknown> = {}): NewRecord => ({
  source: gap.source, kind: 'GAP', at: gap.to, result: gap.how, detail: { from: gap.from.toISOString(), to: gap.to.toISOString(), ...more },
});

export function readGap(record: { source: string; result: string | null; at: Date; detail: unknown }): Gap | null {
  const detail = record.detail as { from?: unknown } | null;
  const from = typeof detail?.from === 'string' ? new Date(detail.from) : null;
  return from && record.result ? { source: record.source as RecordSource, from, to: record.at, how: record.result as GapReason } : null;
}

/** Gaps of the same kind that touch each other are one. */
export function joinGaps(gaps: Gap[]): Gap[] {
  const joined: Gap[] = [];
  for (const gap of [...gaps].sort((a, b) => a.from.getTime() - b.from.getTime())) {
    const same = joined.findLast((item) => item.source === gap.source && item.how === gap.how && gap.from.getTime() <= item.to.getTime());
    if (same) same.to = new Date(Math.max(same.to.getTime(), gap.to.getTime()));
    else joined.push({ ...gap });
  }
  return joined;
}
