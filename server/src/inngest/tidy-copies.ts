import { inngest } from './client.js';
import { tidyCopies } from '../evidence/copies/tidy-copies.js';

/** Makes the originals of files that a later scan has cleared or a broken-off job left, and takes away copies nobody needs. */
export const tidyStoredCopies = inngest.createFunction(
  { id: 'tidy-stored-copies', concurrency: { limit: 1 }, triggers: [{ cron: '5,15,25,35,45,55 * * * *' }] },
  async ({ step }) => step.run('tidy', () => tidyCopies()),
);
