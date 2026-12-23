import { inngest } from './client.js';
import * as types from './types.js';
import { checkRecording } from '../evidence/recording-upload/check-recording.js';
import { endOldUploads } from '../evidence/recording-upload/clean-up.js';
import { queueCheck } from '../evidence/recording-upload/recording-upload.service.js';
import prisma from '../lib/db.js';

/** Reads a recording that arrived in parts once, and makes the evidence record. What never answers is asked again by the round below. */
export const checkSentRecording = inngest.createFunction(
  {
    id: 'check-sent-recording', retries: 3,
    concurrency: [{ limit: 2 }, { limit: 1, key: 'event.data.uploadId' }],
    idempotency: 'event.data.uploadId + "-" + event.data.runId',
    triggers: [{ event: types.recordingSent }],
  },
  async ({ event, step }) => step.run('check', () => checkRecording(event.data.uploadId)),
);

export const endOldRecordingUploads = inngest.createFunction(
  { id: 'end-old-recording-uploads', concurrency: { limit: 1 }, triggers: [{ cron: '*/15 * * * *' }] },
  async ({ step }) => step.run('end', () => endOldUploads((upload) => queueCheck(prisma, upload))),
);
