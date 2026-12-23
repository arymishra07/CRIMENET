import { inngest } from '../client.js';
import { projectCaseGraph } from '../../graph/graph-projector.service.js';

export const graphProjector = inngest.createFunction(
  {
    id: 'graph-projector',
    retries: 3,
    concurrency: 1,
    triggers: [{ event: 'graph.project' }],
  },
  async ({ event, step }) => {
    const { caseId } = event.data;
    
    await step.run('project-case-graph', async () => {
      if (caseId) {
        await projectCaseGraph(caseId);
      }
    });

    return { success: true, caseId };
  }
);
