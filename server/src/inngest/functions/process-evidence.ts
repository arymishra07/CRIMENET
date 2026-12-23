import { inngest } from '../client.js';
import * as types from '../types.js';
import { documentPipeline } from '../pipelines/document.pipeline.js';
import { tabularPipeline } from '../pipelines/tabular.pipeline.js';
import { imagePipeline } from '../pipelines/image.pipeline.js';
import { mediaPipeline } from '../pipelines/media.pipeline.js';
import { readerFor } from '../pipelines/reader-for.js';
import { readFileTimesStep } from '../../evidence/times/read-file-times.js';
import { keepOriginal } from '../../evidence/copies/keep-original.js';
import { findCopiesStep } from '../steps/find-copies.step.js';
import prisma from '../../lib/db.js';
import { mayOpen, mayReadClosed, SCAN_FIELDS } from '../../evidence/scan-state.js';
import { logger } from '../../utils/logger.js';
import { AppError } from '../../types/app-error.js';
import { NonRetriableError } from 'inngest';

/** A little longer than a job that died keeps its claim. */
const WAIT_FOR_ANOTHER_MS = 70_000;

export const processEvidence = inngest.createFunction(
  {
    id: 'process-evidence',
    retries: 3,
    concurrency: {
      limit: 5,
      key: 'event.data.caseId',
    },
    // One run per queueing, so that asking for a file to be read again is not dropped.
    idempotency: 'event.data.evidenceFileId + "-" + event.data.runId',
    triggers: [{ event: types.evidenceReceived }],
    onFailure: async ({ event, error }) => {
      // Mark as failed in DB
      try {
        const evidenceFileId = event.data.event.data.evidenceFileId; // onFailure wraps original event
        await prisma.evidenceFile.update({
          where: { id: evidenceFileId },
          data: { processingStatus: 'FAILED' }
        });
        
        await prisma.evidenceStageLog.create({
          data: {
            evidenceFileId,
            stage: 'FAILED',
            status: 'ERROR',
            startedAt: new Date(),
            finishedAt: new Date(),
            error: error.message
          }
        });
        logger.error({ evidenceFileId, error: error.message }, 'Evidence processing failed completely');
      } catch (err) {
        logger.error({ err }, 'Failed to mark evidence as FAILED in onFailure hook');
      }
    }
  },
  async ({ event, step }) => {
    const { evidenceFileId, caseId, mimeType } = event.data;

    // The stored file says which case it belongs to. A message that says otherwise would write one
    // case's text, people and vectors into another.
    await step.run('check-case', async () => {
      const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: { caseId: true } });
      if (file?.caseId !== caseId) throw new NonRetriableError('The file is not stored under the case this job names.');
    });

    // The file may have been flagged after this job was queued.
    const open = await step.run('check-virus-scan', async () => {
      const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: { ...SCAN_FIELDS, detectedMimeType: true } });
      if (file && (mayOpen(file) || (readerFor(mimeType) === 'recording' && mayReadClosed(file)))) return true;
      const now = new Date();
      await prisma.evidenceStageLog.create({
        data: { evidenceFileId, stage: 'VIRUS_SCAN', status: 'SKIPPED', startedAt: now, finishedAt: now, error: file?.changedOutsideAt ? 'Not read: the file was changed outside the application' : 'Not read: the file has not passed a virus scan' },
      });
      return false;
    });
    if (!open) return { read: false };

    // A file that no scan has cleared stays in quarantine, and its closed reader reads it there.
    const kept = await step.run('keep-original', async () => {
      const kept = await keepOriginal(evidenceFileId, WAIT_FOR_ANOTHER_MS);
      if (kept === 'BUSY') throw new Error('Another job is still making the original of this file');
      return kept;
    });
    if (kept === 'DIFFERS') return { read: false };

    await step.run('mark-processing', async () => {
      await prisma.evidenceFile.update({
        where: { id: evidenceFileId },
        data: { processingStatus: 'PROCESSING' }
      });
      await prisma.evidenceStageLog.create({
        data: {
          evidenceFileId,
          stage: 'INIT',
          status: 'COMPLETED',
          startedAt: new Date(),
          finishedAt: new Date()
        }
      });
    });

    // What the file says about its own time, from the received bytes. A failure does not stop the reading.
    await readFileTimesStep({ step, evidenceFileId, mimeType });

    const reader = readerFor(mimeType);
    const isTabular = reader === 'table';

    if (reader === 'image') {
      await imagePipeline({ event, step });
    } else if (reader === 'table') {
      await tabularPipeline({ event, step });
    } else if (reader === 'recording') {
      await mediaPipeline({ event, step });
    } else if (reader === 'document') {
      await documentPipeline({ event, step });
    } else {
      throw new NonRetriableError(`There is no reader for this kind of file (${mimeType}). It is kept, but nothing was read from it.`);
    }

    await step.run('mark-completed', async () => {
      // A table holds no case data until an officer has imported its rows.
      // A reader that was unsure of the text has already asked for a review; that stands.
      const file = await prisma.evidenceFile.findUnique({
        where: { id: evidenceFileId },
        select: { importSummary: true, processingStatus: true }
      });
      const unimported = isTabular && !file?.importSummary;
      const processingStatus: 'COMPLETED' | 'NEEDS_REVIEW' =
        unimported || file?.processingStatus === 'NEEDS_REVIEW' ? 'NEEDS_REVIEW' : 'COMPLETED';
      await prisma.evidenceFile.update({
        where: { id: evidenceFileId },
        data: { processingStatus }
      });
      await prisma.evidenceStageLog.create({
        data: {
          evidenceFileId,
          stage: 'COMPLETE',
          status: 'COMPLETED',
          startedAt: new Date(),
          finishedAt: new Date()
        }
      });
    });

    await findCopiesStep({ step, evidenceFileId, caseId });

    return { success: true };
  }
);
