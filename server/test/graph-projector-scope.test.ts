/** A case projection copies only mentions found in that case's own evidence. */
import { describe, expect, it, mock } from 'bun:test';

let mentionWhere: unknown;
const statements: string[] = [];
const params: unknown[] = [];
let links: unknown[] = [];
const none = async () => [];
const table = { findMany: none, findUnique: async () => null, update: async () => ({}) };

mock.module('../src/lib/db.js', () => ({
  default: {
    personCase: { findMany: async () => links }, callRecord: table, ownership: table, transaction: table, coOccurrence: table,
    case: table, evidenceFile: table, familyOrAssociate: table, sourceRelationship: table,
    personEvidenceMention: { findMany: async (args: { where: unknown }) => ((mentionWhere = args.where), []) },
  },
}));

mock.module('../src/graph/neo4j.client.js', () => ({
  default: {
    session: () => ({ run: async (cypher: string, values?: unknown) => (params.push(values), void statements.push(cypher)), close: async () => {} }),
  },
}));

const { clearCaseEdges, projectCaseGraph } = await import('../src/graph/graph-projector.service.js');

describe('projectCaseGraph', () => {
  it('filters evidence mentions by the case of the evidence', async () => {
    await projectCaseGraph('case-1');
    expect(mentionWhere).toEqual({
      person: { caseLinks: { some: { caseId: 'case-1' } } },
      evidenceFile: { caseId: 'case-1' },
    });
  });

  it('removes the old edges of the case before writing it again', async () => {
    statements.length = 0;
    await projectCaseGraph('case-1');
    expect(statements[0]).toContain('WHERE r.caseId = $caseId DELETE r');
    expect(statements[1]).toContain('p.id IN $personIds DELETE r');
  });
});

describe('clearCaseEdges', () => {
  it('also clears the ties of a record that was merged away', async () => {
    links = [{ personId: 'kept', person: { mergedFrom: [{ id: 'merged-away' }] } }];
    params.length = 0;
    await clearCaseEdges('case-1');
    expect(params[1]).toEqual({ personIds: ['kept', 'merged-away'] });
    links = [];
  });
});
