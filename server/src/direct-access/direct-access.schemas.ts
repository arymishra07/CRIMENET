/** What the API says about changes made without the application. */
import { z } from 'zod';
import { ATTRIBUTIONS } from './attribution.js';

const time = z.string().describe('ISO 8601, UTC');

export const checkedStateSchema = z.enum(['MATCH', 'MISMATCH', 'MISSING', 'ERROR']);

/** What was found at the last look. Kept with the incident. */
export const foundSchema = z.object({
  check: checkedStateSchema.nullable().describe('ERROR: it could not be checked. That is never "unchanged".'),
  changed: z.enum(['FILE', 'ROW', 'FILE_AND_ROW', 'NOTHING']).nullable().describe('The stored bytes, the database row about them, or both'),
  recordedSha256: z.string().nullable(),
  presentSha256: z.string().nullable(),
  recordedSizeBytes: z.string().nullable(),
  presentSizeBytes: z.string().nullable(),
  storeChangedAt: time.nullable().describe('The time the store gives for the last write'),
  checkedAt: time.nullable(),
});
export type Found = z.infer<typeof foundSchema>;

const actSchema = z.object({
  at: time,
  account: z.string().nullable().describe('Null: the request carried no account'),
  holder: z.enum(['PERSONAL', 'SHARED', 'UNLISTED']).describe('Made for one person, used by several, or not in the list of accounts'),
  address: z.string().nullable().describe('Null: from the machine itself'),
  program: z.string().nullable(),
  operation: z.string(),
  target: z.string().nullable(),
  exact: z.boolean().describe('False: the record names the table or the folder, not the row or the file'),
});

const sessionSchema = z.object({
  account: z.string(), holder: actSchema.shape.holder, address: z.string().nullable(), program: z.string().nullable(), from: time, to: time.nullable(),
});

const gapSchema = z.object({
  source: z.enum(['FILES', 'DATABASE_LOG', 'DATABASE_ROWS', 'COLLECTOR']), from: time, to: time,
  how: z.enum(['SILENT', 'LOST', 'RESTARTED', 'PROTECTION_OFF', 'PROTECTION_CHANGED', 'AWAY', 'LATE', 'NOT_SET_UP']),
});

const lookSchema = z.object({ name: z.string(), at: time, note: z.string() }).nullable();

export const outsideSummarySchema = z.object({
  id: z.string(),
  kind: z.enum(['FILE', 'OBJECT', 'ROWS', 'PROTECTION', 'RECORDS']),
  state: z.enum(['OPEN', 'CLOSED']),
  about: z.string().describe('File, name in the store, transaction or source of records. Empty for the cyber security head, like everything else that would name a case or a file'),
  evidenceFileId: z.string().nullable(),
  caseId: z.string().nullable(),
  windowFrom: time.nullable().describe('Last time it was known to be good'),
  windowTo: time.describe('First time it was found changed'),
  createdAt: time,
  found: foundSchema.nullable(),
  administrator: lookSchema,
  officer: lookSchema,
});
export type OutsideSummary = z.infer<typeof outsideSummarySchema>;

export const outsideReportSchema = outsideSummarySchema.extend({
  attribution: z.enum(ATTRIBUTIONS),
  named: z.array(actSchema).describe('The records behind the answer'),
  others: z.array(actSchema).describe('Other acts in the same time that do not fit the moment of the change'),
  refused: z.array(actSchema).describe('Tried and refused'),
  sessions: z.array(sessionSchema).describe('Accounts with a direct connection to the database in that time'),
  gaps: z.array(gapSchema),
  storeTimeFits: z.boolean().nullable().describe('False: the time in the store lies before the last good check, so it was set back or cannot be right'),
  mayLookAs: z.enum(['ADMINISTRATOR', 'OFFICER']).nullable(),
});
export type OutsideReport = z.infer<typeof outsideReportSchema>;

export const lookBody = z.object({ note: z.string().trim().min(5).max(1000) });

export const recordingStateSchema = z.object({
  recorder: z.enum(['RUNNING', 'STOPPED', 'NOT_SET_UP']),
  lastSignAt: time.nullable(),
  sources: z.record(z.enum(['FILES', 'DATABASE_LOG', 'DATABASE_ROWS']), z.enum(['LIVE', 'SILENT', 'OFF', 'NOT_SET_UP'])),
  accounts: z.object({ database: z.enum(['SEPARATE', 'SHARED']), files: z.enum(['SEPARATE', 'SHARED']) }),
  switchedOff: z.array(z.string()).describe('Parts of the watch in the database that are missing or off'),
  forwarding: z.enum(['OFF', 'DONE', 'FAILED']).describe('Copy to a second machine inside the network'),
  files: z.object({ stored: z.number().int(), checked: z.number().int(), oldestCheckAt: time.nullable(), locked: z.number().int(), notCheckable: z.number().int() }),
});
export type RecordingState = z.infer<typeof recordingStateSchema>;
