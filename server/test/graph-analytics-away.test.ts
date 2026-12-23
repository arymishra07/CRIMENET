/** Groups, central people and ties are worked out in the graph database. Without it the officer is told so, not "computing" for ever. */
import { beforeEach, expect, it, mock } from 'bun:test';
import type { Request, Response } from 'express';

let answers = true;
let sent: string[] = [];
const real = await import('../src/graph/neo4j.client.js');
mock.module('../src/graph/neo4j.client.js', () => ({ ...real, graphAnswers: async () => answers }));
mock.module('../src/lib/db.js', () => ({
  default: { case: { findUnique: async () => ({ graphVersion: 3 }) }, analyticsSnapshot: { findUnique: async () => null } },
}));
mock.module('../src/inngest/client.js', () => ({ inngest: { send: async ({ data }: { data: { kind: string } }) => void sent.push(data.kind), createFunction: () => ({}) } }));
const { getCentrality, getCommunities, getLinkPredictions } = await import('../src/controllers/graph.controller.js');

const ask = async (handler: (req: Request, res: Response) => Promise<void>) => {
  let status = 0;
  const res = { status: (code: number) => ((status = code), res), json: () => res } as unknown as Response;
  await handler({ params: { caseId: 'case-1' }, query: {} } as unknown as Request, res);
  return status;
};
beforeEach(() => { sent = []; });

it('starts the work and says that it is being computed', async () => {
  answers = true;
  for (const handler of [getCentrality, getCommunities, getLinkPredictions]) expect(await ask(handler)).toBe(202);
  expect(sent).toEqual(['centrality', 'community', 'link-prediction']);
});

it('says that it cannot be worked out while the graph database does not answer, and starts nothing', async () => {
  answers = false;
  for (const handler of [getCentrality, getCommunities, getLinkPredictions]) {
    await expect(ask(handler)).rejects.toMatchObject({ statusCode: 503, message: expect.stringContaining('graph database') });
  }
  expect(sent).toEqual([]);
});
