import { describe, expect, it } from 'bun:test';
import { matchNotes, type Note } from './announcements.js';

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 23, 10, 0, seconds));
const key = 'working/e1/copy.pdf';
const note = (id: string, more: Partial<Note> = {}): Note => ({ id, storageKey: key, kind: 'WRITE', announcedAt: at(0), endedAt: at(10), recordSeq: null, ...more });
const record = (seq: number, more: Partial<{ target: string | null; kind: string; at: Date }> = {}) => ({ seq: BigInt(seq), target: key, kind: 'WRITE', at: at(8), ...more });
const matched = (records: ReturnType<typeof record>[], notes: Note[]) => [...matchNotes(records, notes)].map(([seq, id]) => [Number(seq), id]);

describe('a record of the store and the note the application made beforehand', () => {
  it('belong together by name, kind and time', () => {
    expect(matched([record(1)], [note('a')])).toEqual([[1, 'a']]);
    expect(matched([record(1, { target: 'working/e2/copy.pdf' }), record(2, { kind: 'DELETE' }), record(3, { target: null })], [note('a')])).toEqual([]);
  });

  it('allow for two clocks, and for nothing more', () => {
    expect(matched([record(1, { at: at(-4) })], [note('a')])).toEqual([[1, 'a']]);
    expect(matched([record(1, { at: at(-6) })], [note('a')])).toEqual([]);
    expect(matched([record(1, { at: at(14) })], [note('a')])).toEqual([[1, 'a']]);
    expect(matched([record(1, { at: at(16) })], [note('a')])).toEqual([]);
  });

  it('are one to one: a second write to the same name has no note', () => {
    expect(matched([record(1), record(2)], [note('a')])).toEqual([[1, 'a']]);
    expect(matched([record(1), record(2)], [note('b', { announcedAt: at(5) }), note('a')])).toEqual([[1, 'a'], [2, 'b']]);
  });

  it('stay together when the same records are looked at again', () => {
    expect(matched([record(1), record(2)], [note('a', { recordSeq: 1n })])).toEqual([[1, 'a']]);
    expect(matched([record(2)], [note('a', { recordSeq: 1n })])).toEqual([]);
  });

  it('may still find each other when the server died before it noted the end, but only for a day', () => {
    const open = note('a', { endedAt: null });
    expect(matched([record(1, { at: new Date(at(0).getTime() + 3_600_000) })], [open])).toEqual([[1, 'a']]);
    expect(matched([record(1, { at: new Date(at(0).getTime() + 25 * 3_600_000) })], [open])).toEqual([]);
  });
});
