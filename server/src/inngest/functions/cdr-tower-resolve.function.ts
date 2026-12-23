import { inngest } from '../client.js';
import { resolveCellTowerFks } from '../../cdr/cell-tower.service.js';

export const resolveCdrCellTowers = inngest.createFunction(
  {
    id: 'resolve-cdr-cell-towers',
    name: 'Resolve CDR Cell Towers',
    concurrency: 1, // Avoid DB lock contention for large updates
    triggers: [{ event: 'cdr.towers.resolve' }], // changed to standard format
  },
  async ({ event, step }) => {
    const caseId = event.data?.caseId;
    
    // Process in batches until no more records need resolving
    let totalResolved = 0;
    let resolvedInBatch = 0;
    
    do {
      resolvedInBatch = await step.run('resolve-batch', async () => {
        return resolveCellTowerFks(caseId, 5000);
      });
      totalResolved += resolvedInBatch;
    } while (resolvedInBatch > 0);

    return { totalResolved };
  }
);
