/** The times a file carries inside it, as they are kept: which kinds of file have a reader, and what a reading says. */
import { z } from 'zod';
import type { FileTimeReading } from '../../generated/prisma/client.js';
import { mediaReport } from '../media/media-report.js';
import { isRecording } from '../media/media-types.js';
import type { Facts, FileTime } from './time-gap.js';

export const READ_HERE = [
  'image/jpeg', 'image/png', 'image/webp', 'image/tiff', 'image/heic', 'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];
const NEVER_HAVE_ONE = ['text/csv', 'text/plain', 'application/json'];

export const fileTime = z.object({
  kind: z.enum(['TAKEN', 'DIGITISED', 'CREATED', 'CHANGED']),
  field: z.string().max(100),
  written: z.string().max(100),
  local: z.string().regex(/^\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\d)?$/).nullable(),
  offset: z.string().regex(/^[+-]\d\d:\d\d$/).nullable(),
});
export type Outcome = Pick<FileTimeReading, 'outcome' | 'error'> & { times: FileTime[]; tryAgain?: boolean };
export const failed = (error: string, tryAgain = false): Outcome => ({ outcome: 'ERROR', times: [], error, tryAgain });

/** Times written in a file, none of them a date, are no reading; and they are not "no time" either. */
export function outcomeOf(times: FileTime[]): Outcome {
  if (times.length === 0) return { outcome: 'NONE', times, error: null };
  if (times.some((time) => time.local)) return { outcome: 'FOUND', times, error: null };
  return { outcome: 'ERROR', times, error: 'What is written there is no date' };
}

/** The clocks of a recording were read with its tracks. They are not read a second time. */
function timesOfRecording(report: unknown): FileTime[] | null {
  const read = mediaReport.safeParse(report);
  if (!read.success) return null;
  const seen = new Set<string>();
  return read.data.clocks.flatMap(({ field, value, zone }): FileTime[] => {
    // A sample count, not a clock; and the tracks usually repeat the clock of the file.
    if (field === 'time_reference' || seen.has(`${field} ${value}`)) return [];
    seen.add(`${field} ${value}`);
    const parts = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d:\d\d)(?:\.\d+)?)?/.exec(value);
    const stated = zone && /^([+-]\d\d):?(\d\d)$/.exec(zone);
    return [{
      kind: 'CREATED', field, written: value,
      local: parts ? (parts[2] ? `${parts[1]}T${parts[2]}` : parts[1]!) : null,
      offset: zone === 'Z' ? '+00:00' : stated ? `${stated[1]}:${stated[2]}` : null,
    }];
  });
}

const notRead: Facts['reading'] = { state: 'NOT_READ', times: [], error: null, readAt: null };

/** What is known of a file's own times. `row` and `recording` are the newest readings on record. */
export function readingOf(
  mimeType: string | null,
  row: Pick<FileTimeReading, 'outcome' | 'times' | 'error' | 'createdAt'> | undefined,
  recording: { report: unknown; createdAt: Date } | undefined,
): Facts['reading'] {
  if (isRecording(mimeType)) {
    if (!recording) return notRead;
    const times = timesOfRecording(recording.report);
    const { outcome, error } = times ? outcomeOf(times) : failed('The stored reading is not in a known form');
    return { state: outcome, times: times ?? [], error, readAt: recording.createdAt };
  }
  if (NEVER_HAVE_ONE.includes(mimeType ?? '')) return { state: 'NONE', times: [], error: null, readAt: null };
  if (!READ_HERE.includes(mimeType ?? '')) return { state: 'ERROR', times: [], error: 'There is no reader for the times in this kind of file', readAt: null };
  if (!row) return notRead;
  const times = z.array(fileTime).safeParse(row.times);
  if (!times.success) return { state: 'ERROR', times: [], error: 'The stored reading is not in a known form', readAt: row.createdAt };
  return { state: row.outcome, times: times.data, error: row.error, readAt: row.createdAt };
}
