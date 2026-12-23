import { inngest } from './client.js';
import { endUnusedIntakes } from '../evidence/fir-intake.service.js';
import { keepOriginal } from '../evidence/copies/keep-original.js';
import { anchorIntake, noteNotRead, readIntake } from '../evidence/fir-intake-reading.js';
import { logger } from '../utils/logger.js';
import { finalIfAboutTheFile } from './steps/final-failure.js';

/** An FIR that was given before its case: its fingerprint goes to the ledger, and its fields are read for the form. */
export const firIntakeReceived = inngest.createFunction(
  {
    id: 'fir-intake-received',
    retries: 2,
    concurrency: { limit: 3 },
    triggers: [{ event: 'fir-intake.received' }],
    onFailure: async ({ event }) => void (await noteNotRead(String(event.data.event.data.intakeId))),
  },
  async ({ event, step }) => {
    const id = String(event.data.intakeId);
    // A ledger that is away holds nothing up; the evidence file is entered again when it exists.
    await step.run('anchor', () => anchorIntake(id).catch((err) => (logger.error({ err, intakeId: id }, 'The fingerprint of an FIR was not entered in the ledger'), false)));
    await step.run('keep-original', async () => {
      if ((await keepOriginal(id, 70_000)) === 'BUSY') throw new Error('Another job is still making the original of this FIR');
    });
    await step.run('read', () => readIntake(id).catch((error: unknown) => { throw finalIfAboutTheFile(error); }));
  },
);

export const endUnusedFirIntakes = inngest.createFunction(
  { id: 'end-unused-fir-intakes', concurrency: { limit: 1 }, triggers: [{ cron: '25 * * * *' }] },
  async ({ step }) => step.run('end', () => endUnusedIntakes()),
);
