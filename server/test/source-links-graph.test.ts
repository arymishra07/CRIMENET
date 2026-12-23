/** What the graph holds of the links between files: the accepted ones, and nothing that was taken back. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeGraph } from './helpers/fake-graph.js';

type Row = { id: string; caseId: string; kind: string; fromVersionId: string; toVersionId: string; reviews: Array<{ decision: string }>; from: { evidenceFile: Record<string, string | null> } };
let links: Row[] = [];
let versions = 0;
const none = async () => [];
const table = { findMany: none, findUnique: async () => null, update: async () => void versions++ };
const graph = fakeGraph();
const files = ['copy', 'original', 'letter'].map((id) => ({ id, caseId: 'case-1', sourceType: null }));

mock.module('../src/lib/db.js', () => ({
  default: {
    personCase: table, callRecord: table, ownership: table, transaction: table, coOccurrence: table, case: table,
    familyOrAssociate: table, personEvidenceMention: table,
    evidenceFile: { findMany: async ({ where }: any) => files.filter((file) => file.caseId === where.caseId) },
    // The newest decision only, as the real query asks for it.
    sourceRelationship: {
      findMany: async ({ where }: any) => links.filter((link) => link.caseId === where.caseId).map((link) => ({ ...link, reviews: link.reviews.slice(-1) })),
    },
  },
}));
mock.module('../src/graph/neo4j.client.js', () => ({ default: graph.driver }));

const { projectCaseGraph } = await import('../src/graph/graph-projector.service.js');
const { acceptedSourceLinks } = await import('../src/provenance/accepted-links.js');
const { graphStateOf } = await import('../src/graph/source-links.js');

const link = (id: string, kind: string, ...decisions: string[]): Row => ({
  id, caseId: 'case-1', kind, fromVersionId: 'copy', toVersionId: 'original', reviews: decisions.map((decision) => ({ decision })),
  from: { evidenceFile: { detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', sourceType: null, firStanding: 'SAID_NOT_FIR' } },
});
const state = async () => graphStateOf('case-1', await acceptedSourceLinks('case-1'), 50);

beforeEach(() => {
  graph.edges.clear();
  graph.state.down = graph.state.silent = false;
  versions = 0;
  links = [];
});

describe('the projection of links between files', () => {
  it('writes the accepted ones, each under its own name, and no candidate or dismissed one', async () => {
    links = [
      link('l-1', 'DUPLICATE_OF', 'ACCEPTED'), link('l-2', 'CONTRADICTS', 'NEEDS_MORE', 'ACCEPTED'), link('l-3', 'CITES'),
      link('l-4', 'DERIVED_FROM', 'DISMISSED'), link('l-5', 'SUPPORTS', 'ACCEPTED', 'NEEDS_MORE'),
    ];
    await projectCaseGraph('case-1');
    expect(Object.fromEntries(graph.edges)).toEqual({
      'l-1': { type: 'DUPLICATE_OF', from: 'copy', to: 'original', caseId: 'case-1' },
      'l-2': { type: 'CONTRADICTS', from: 'copy', to: 'original', caseId: 'case-1' },
    });
    expect(await state()).toBe('UP_TO_DATE');
  });

  it('gives the same graph when it is run again', async () => {
    links = [link('l-1', 'DUPLICATE_OF', 'ACCEPTED'), link('l-2', 'CITES', 'ACCEPTED')];
    await projectCaseGraph('case-1');
    const first = Object.fromEntries(graph.edges);
    await projectCaseGraph('case-1');
    expect(Object.fromEntries(graph.edges)).toEqual(first);
  });

  it('takes a link out again after a later decision against it, and puts it back after another', async () => {
    links = [link('l-1', 'DUPLICATE_OF', 'ACCEPTED')];
    await projectCaseGraph('case-1');
    links = [link('l-1', 'DUPLICATE_OF', 'ACCEPTED', 'DISMISSED')];
    expect(await state()).toBe('NOT_UP_TO_DATE');
    await projectCaseGraph('case-1');
    expect(graph.edges.size).toBe(0);
    expect(await state()).toBe('UP_TO_DATE');
    links = [link('l-1', 'DUPLICATE_OF', 'ACCEPTED', 'DISMISSED', 'ACCEPTED')];
    await projectCaseGraph('case-1');
    expect([...graph.edges.keys()]).toEqual(['l-1']);
  });

  it('leaves the links of another case alone', async () => {
    graph.edges.set('theirs', { type: 'DUPLICATE_OF', from: 'x', to: 'y', caseId: 'case-2' });
    await projectCaseGraph('case-1');
    expect([...graph.edges.keys()]).toEqual(['theirs']);
  });

  it('fails without counting as done when the graph is away, and catches up on the next run', async () => {
    links = [link('l-1', 'DUPLICATE_OF', 'ACCEPTED')];
    graph.state.down = true;
    await expect(projectCaseGraph('case-1')).rejects.toThrow('ServiceUnavailable');
    expect(versions).toBe(0);
    expect(await acceptedSourceLinks('case-1')).toHaveLength(1);
    graph.state.down = false;
    await projectCaseGraph('case-1');
    expect(await state()).toBe('UP_TO_DATE');
  });
});

describe('the state of the graph', () => {
  it('is "not up to date" when the graph is away or does not answer, also when there is no link', async () => {
    graph.state.down = true;
    expect(await state()).toBe('NOT_UP_TO_DATE');
    graph.state.down = false;
    graph.state.silent = true;
    const started = Date.now();
    expect(await state()).toBe('NOT_UP_TO_DATE');
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
