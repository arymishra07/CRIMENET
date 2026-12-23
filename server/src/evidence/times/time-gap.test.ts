/** What is said about the time before an upload, and what has to be explained. */
import { describe, expect, test } from 'bun:test';
import { assess, duration, type Facts } from './time-gap.js';

const at = (iso: string) => new Date(iso);
const limits = { gapHours: 72, beforeOffenceDays: 365 };
const uploadedAt = at('2026-12-22T08:30:00Z');
const taken = (local: string | null, offset: string | null = null, kind: 'TAKEN' | 'CHANGED' = 'TAKEN') =>
  ({ kind, field: 'EXIF DateTimeOriginal', written: 'as written', local, offset });
const facts = (over: Partial<Facts> = {}): Facts => ({
  uploadedAt, offenceAt: at('2026-12-21T18:00:00Z'), collections: [], explanations: [],
  reading: { state: 'FOUND', times: [taken('2026-12-22T12:00:00', '+05:30')], error: null, readAt: uploadedAt },
  ...over,
});
const reading = (state: 'NONE' | 'ERROR' | 'NOT_READ', error: string | null = null) => ({ state, times: [], error, readAt: null });
const stated = (collectedAt: string | null, createdAt = uploadedAt) =>
  ({ collectedAt: collectedAt ? at(collectedAt) : null, enteredAs: collectedAt, collectedBy: 'HC Meena', source: 'phone of the informant', by: 'Asha Rao', createdAt });
const codes = (over: Partial<Facts>) => assess(facts(over), limits).mark.open.map(({ code }) => code);
const text = (over: Partial<Facts>) => assess(facts(over), limits).lines.map((line) => `${line.origin}: ${line.text}`).join('\n');

describe('the gap before upload', () => {
  test('is told in plain words, with the origin of every time', () => {
    const { lines, mark } = assess(facts({ collections: [stated('2026-12-22T13:00:00+05:30')] }), limits);
    expect(mark).toEqual({ state: 'NOTHING_OPEN', open: [] });
    expect(lines.map((line) => line.origin)).toEqual(['FILE', 'FILE', 'OFFICER', 'OFFICER', 'SERVER']);
    expect(lines.map((line) => line.text)).toEqual([
      'The file says it was taken on 22 December 2026, 12:00 (UTC+05:30).',
      'From that time to the upload: 2 hours.',
      'Asha Rao states: collected on 22 December 2026, 13:00 Indian time, by HC Meena, from phone of the informant.',
      'From the stated collection to the upload: 1 hour.',
      'This server received the file on 22 December 2026, 14:00 Indian time.',
    ]);
  });

  test('never says that a file was changed, was not changed, or is genuine', () => {
    for (const over of [{}, { reading: reading('NONE') }, { reading: reading('ERROR', 'damaged') }, { reading: { ...facts().reading, times: [taken('2030-01-01T00:00:00')] } }]) {
      const said = JSON.stringify(assess(facts(over), limits));
      expect(said).not.toMatch(/tamper|genuine|authentic|original file|unchanged|not been changed|forged|fake/i);
      expect(said).toContain('cannot say what happened to it before');
    }
  });

  test('an unknown zone stays unknown and gives a range', () => {
    expect(text({ reading: { ...facts().reading, times: [taken('2026-12-20T12:00:00')] } }))
      .toContain('taken on 20 December 2026, 12:00. It names no time zone.\nFILE: From that time to the upload: between 32 and 58 hours, because the zone is not known.');
  });

  test('a day without a time is a whole day', () => {
    const times = [taken('2026-12-19', '+05:30')];
    expect(text({ reading: { ...facts().reading, times } })).toContain('taken on 19 December 2026 (UTC+05:30).');
    expect(codes({ reading: { ...facts().reading, times } })).toEqual(['LONG_GAP']);
  });
});

describe('what has to be explained', () => {
  test('a time in the file that is later than the stated collection', () => {
    // The file was taken at 12:00 Indian time, which is 06:30 in UTC.
    expect(codes({ collections: [stated('2026-12-22T06:26:00Z')] })).toEqual([]);
    expect(codes({ collections: [stated('2026-12-22T06:24:00Z')] })).toEqual(['AFTER_COLLECTION']);
    const saved = { ...facts().reading, times: [taken('2026-12-22T09:00:00', '+05:30'), taken('2026-12-22T13:00:00', '+05:30', 'CHANGED')] };
    expect(codes({ reading: saved, collections: [stated('2026-12-22T04:00:00Z')] })).toEqual(['AFTER_COLLECTION']);
    // Without a zone the written clock can be up to 14 hours earlier, and then nothing is certain.
    expect(codes({ reading: { ...facts().reading, times: [taken('2026-12-22T12:00:00')] }, collections: [stated('2026-12-22T00:00:00Z')] })).toEqual([]);
    const later = at('2026-12-22T09:00:00Z');
    expect(codes({ collections: [stated('2026-12-22T06:00:00Z')], explanations: [{ codes: ['AFTER_COLLECTION'], explanation: 'The clock of the phone was wrong', by: 'Asha Rao', createdAt: later }] })).toEqual([]);
  });

  test('a file without a time, also when an officer stated the collection', () => {
    expect(codes({ reading: reading('NONE') })).toEqual(['NO_TIME']);
    expect(codes({ reading: reading('NONE'), collections: [stated('2026-12-22T08:00:00Z')] })).toEqual(['NO_TIME']);
  });

  test('a time in the future, but not a clock a few minutes fast or one that may only be in another zone', () => {
    const times = (local: string, offset: string | null) => ({ reading: { ...facts().reading, times: [taken(local, offset)] } });
    expect(codes(times('2026-12-22T14:20:00', '+05:30'))).toEqual(['FUTURE']);
    expect(codes(times('2026-12-22T14:04:00', '+05:30'))).toEqual([]);
    expect(codes(times('2026-12-22T14:20:00', null))).toEqual([]);
    expect(codes(times('2026-12-23T00:00:00', null))).toEqual(['FUTURE']);
    expect(codes({ collections: [stated('2026-12-22T09:30:00Z')] })).toEqual(['FUTURE']);
  });

  test('a gap over the setting, from the file or from what was stated', () => {
    const times = (local: string) => ({ reading: { ...facts().reading, times: [taken(local, '+00:00')] } });
    expect(codes(times('2026-12-19T08:30:00'))).toEqual([]);
    expect(codes(times('2026-12-19T08:29:00'))).toEqual(['LONG_GAP']);
    expect(codes({ collections: [stated('2026-12-10T08:30:00Z')] })).toEqual(['LONG_GAP', 'AFTER_COLLECTION']);
    expect(assess(facts(times('2026-12-19T08:29:00')), { ...limits, gapHours: 100 }).mark.open).toEqual([]);
  });

  test('a time long before the offence', () => {
    const old = { reading: { ...facts().reading, times: [taken('2020-01-01T00:00:00', '+05:30')] } };
    expect(codes(old)).toEqual(['BEFORE_OFFENCE', 'LONG_GAP']);
    expect(codes({ ...old, offenceAt: at('2020-06-01T00:00:00Z') })).toEqual(['LONG_GAP']);
  });

  test('the time of making is weighed, not that of a later change', () => {
    const times = [taken('2026-12-22T13:30:00', '+05:30', 'CHANGED'), taken('2026-12-01T10:00:00', '+05:30')];
    expect(codes({ reading: { ...facts().reading, times } })).toEqual(['LONG_GAP']);
  });

  test('a failed or missing reading is not known, and never "no time"', () => {
    for (const state of ['ERROR', 'NOT_READ'] as const) {
      expect(assess(facts({ reading: reading(state, state === 'ERROR' ? 'The file is damaged' : null) }), limits).mark).toEqual({ state: 'NOT_KNOWN', open: [] });
      expect(text({ reading: reading(state) })).not.toContain('no time of its own');
    }
    expect(text({ reading: reading('ERROR', 'The file is damaged') })).toContain('FILE: The times in the file could not be read: The file is damaged');
    expect(codes({ reading: reading('ERROR', 'x'), collections: [stated('2026-12-01T00:00:00Z')] })).toEqual(['LONG_GAP']);
  });

  test('something written that is no date is shown as written', () => {
    const times = [taken(null), taken('2026-12-22T12:00:00', '+05:30', 'CHANGED')];
    expect(text({ reading: { ...facts().reading, times } })).toContain('"as written", which is no date this server can read');
  });
});

describe('an explanation', () => {
  const old = { reading: { ...facts().reading, times: [taken('2026-12-01T10:00:00', '+05:30')] } };
  const explained = (code: string, createdAt: string) => ({ codes: [code], explanation: 'The phone was in the malkhana', by: 'Asha Rao', createdAt: at(createdAt) });

  test('settles what was open when it was written, and is shown', () => {
    const view = assess(facts({ ...old, explanations: [explained('LONG_GAP', '2026-12-22T09:00:00Z')] }), limits);
    expect(view.mark).toEqual({ state: 'EXPLAINED', open: [] });
    expect(view.lines.at(-1)).toEqual({ origin: 'OFFICER', text: 'Asha Rao explained on 22 December 2026, 14:30 Indian time: The phone was in the malkhana' });
  });

  test('does not settle something else, or facts that came after it', () => {
    expect(codes({ ...old, explanations: [explained('NO_TIME', '2026-12-22T09:00:00Z')] })).toEqual(['LONG_GAP']);
    const later = { ...old, explanations: [explained('LONG_GAP', '2026-12-22T09:00:00Z')], collections: [stated('2026-12-02T00:00:00Z', at('2026-12-22T10:00:00Z'))] };
    expect(codes(later)).toEqual(['LONG_GAP']);
  });
});

test('durations are short and whole', () => {
  const hour = 3_600_000;
  expect([30_000, hour / 2, hour, 47 * hour, 50 * hour, 80 * hour, 800 * 24 * hour].map(duration))
    .toEqual(['less than a minute', '30 minutes', '1 hour', '47 hours', '50 hours', '3 days', '800 days']);
});
