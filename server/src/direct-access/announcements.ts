/**
 * What the application wrote down before it wrote or removed something in the file store, held against the log of the
 * store. One note stands for one record. Whatever has no note was done by somebody else, whichever key it was done with.
 */
import type { AnnouncedWrite } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { CLOCK_SLACK_MS } from './suspicion.js';

/** A note without an end: the server died, and the store may still finish what it was sent. */
const OPEN_FOR_MS = 86_400_000;

export type Note = Pick<AnnouncedWrite, 'id' | 'storageKey' | 'kind' | 'announcedAt' | 'endedAt' | 'recordSeq'>;
interface StoreRecord { seq: bigint; at: Date; target: string | null; kind: string }

/** The note of each record that has one. */
export function matchNotes(records: StoreRecord[], notes: Note[]): Map<bigint, string> {
  const found = new Map<bigint, string>();
  const byName = Map.groupBy(notes, ({ kind, storageKey }) => `${kind} ${storageKey}`);
  for (const all of byName.values()) all.sort((a, b) => a.announcedAt.getTime() - b.announcedAt.getTime());
  const used = new Set<string>();
  for (const { seq, at, target, kind } of [...records].sort((a, b) => (a.seq < b.seq ? -1 : 1))) {
    const candidates = byName.get(`${kind} ${target}`) ?? [];
    const own = candidates.find(({ recordSeq }) => recordSeq === seq);
    const free = own ?? candidates.find(({ id, recordSeq, announcedAt, endedAt }) =>
      recordSeq === null && !used.has(id) && at.getTime() >= announcedAt.getTime() - CLOCK_SLACK_MS
      && at.getTime() <= (endedAt ?? new Date(announcedAt.getTime() + OPEN_FOR_MS)).getTime() + CLOCK_SLACK_MS);
    if (!free) continue;
    used.add(free.id);
    found.set(seq, free.id);
  }
  return found;
}

export interface Announcements {
  /** Null: the record is from the time before the application wrote anything down. */
  has(record: StoreRecord): boolean | null;
  notes: Map<bigint, string>;
}

export async function announcementsFor(records: Array<StoreRecord & { source: string; account: string | null; result: string | null }>, applicationKey: string): Promise<Announcements> {
  const own = records.filter((record) => record.source === 'FILES' && record.account === applicationKey && record.result === 'DONE' && (record.kind === 'WRITE' || record.kind === 'DELETE'));
  const [first, notes] = await Promise.all([
    prisma.announcedWrite.findFirst({ orderBy: { announcedAt: 'asc' }, select: { announcedAt: true } }),
    prisma.announcedWrite.findMany({
      where: { storageKey: { in: [...new Set(own.map(({ target }) => target ?? ''))] } },
      select: { id: true, storageKey: true, kind: true, announcedAt: true, endedAt: true, recordSeq: true },
    }),
  ]);
  const matched = matchNotes(own, notes);
  return {
    has: ({ seq, at }) => matched.has(seq) || (!first || at.getTime() < first.announcedAt.getTime() - CLOCK_SLACK_MS ? null : false),
    notes: matched,
  };
}

/** Written before the records count as judged: a note that was used once is never used for a second write. */
export async function useNotes(notes: Map<bigint, string>): Promise<void> {
  if (notes.size === 0) return;
  await prisma.$executeRaw`
    UPDATE "announced_write" w SET "recordSeq" = m."seq"
    FROM unnest(${[...notes.values()]}::text[], ${[...notes.keys()]}::bigint[]) AS m("id", "seq")
    WHERE w."id" = m."id" AND w."recordSeq" IS NULL`;
}
