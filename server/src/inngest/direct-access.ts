/** Jobs that find, record and prove changes made without the application. */
import { inngest } from './client.js';
import { env } from '../env.js';
import { judgeNewRecords, watchRecorder } from '../direct-access/judge.js';
import { anchorRecords, verifyRecords } from '../direct-access/record-anchor.js';
import { checkStoredFiles } from '../direct-access/stored-check.js';

export const watchDirectAccess = inngest.createFunction(
  { id: 'watch-direct-access', concurrency: { limit: 1 }, triggers: [{ cron: '* * * * *' }] },
  async ({ step }) => ({
    records: await step.run('judge-new-records', () => judgeNewRecords()),
    recorderSilent: await step.run('watch-recorder', () => watchRecorder()),
  }),
);

/** Ends before the next one begins. */
const MOST_TIME_MS = 8 * 60_000;

export const checkStoredOriginals = inngest.createFunction(
  { id: 'check-stored-originals', concurrency: { limit: 1 }, triggers: [{ cron: '*/10 * * * *' }] },
  async ({ step }) => step.run('check-files', () => checkStoredFiles(BigInt(env.STORED_CHECK_MB_PER_RUN) * 1_048_576n, MOST_TIME_MS)),
);

export const anchorDirectRecords = inngest.createFunction(
  { id: 'anchor-direct-records', concurrency: { limit: 1 }, triggers: [{ cron: '*/15 * * * *' }] },
  async ({ step }) => step.run('anchor-records', () => anchorRecords()),
);

export const verifyDirectRecords = inngest.createFunction(
  { id: 'verify-direct-records', triggers: [{ cron: '30 2 * * *' }] },
  async ({ step }) => step.run('verify-records', () => verifyRecords()),
);
