import { describe, expect, test } from 'bun:test';
import { collectGraphFacts, type graphTools } from '../src/rag/graph-facts.js';

const calls: string[] = [];
const tools = (over: Record<string, unknown[]> = {}) => {
  calls.length = 0;
  const make = (name: string) => async (_input: unknown, caseId: string) => (calls.push(`${name}:${caseId}`), over[name] ?? []);
  return {
    getProfile: make('getProfile'), neighbors: make('neighbors'), pathBetween: make('pathBetween'),
    commonContacts: make('commonContacts'), centralityTop: make('centralityTop'),
  } as unknown as typeof graphTools;
};

describe('chart facts for an answer', () => {
  test('say what a person holds and who they are linked to, with the file behind the link', async () => {
    const facts = await collectGraphFacts('case-1', 'who is Ravi?', ['p1'], tools({
      getProfile: [{ person: { fullName: 'Ravi Kumar' }, assets: [{ assetType: 'Phone', label: '9800000001' }] }],
      neighbors: [{ fullName: 'Sunil Verma', relType: 'ASSOCIATED_WITH', sourceEvidenceId: 'f1' }],
    }));
    expect(facts).toEqual([
      { text: 'Ravi Kumar is recorded as holding the Phone 9800000001.', evidenceFileId: null },
      { text: 'Ravi Kumar is recorded as associated with Sunil Verma.', evidenceFileId: 'f1' },
    ]);
    expect(calls.every((call) => call.endsWith(':case-1'))).toBe(true);
  });

  test('give the chain between two people', async () => {
    const facts = await collectGraphFacts('case-1', 'how are they linked?', ['p1', 'p2'], tools({
      pathBetween: [{ names: ['Ravi', 'Meena', 'Sunil'], relTypes: ['CALLED', 'ASSOCIATED_WITH'] }],
    }));
    expect(facts[0]!.text).toBe('Shortest chain of links on the chart: Ravi, who called or was called by Meena, who is recorded as associated with Sunil.');
  });

  test('say nothing about someone who is not in the case', async () => {
    expect(await collectGraphFacts('case-1', 'who is X?', ['p9'], tools())).toEqual([]);
  });

  test('rank people only when the question asks who matters', async () => {
    const ranked = tools({ centralityTop: [{ fullName: 'Ravi' }, { fullName: 'Meena' }] });
    expect(await collectGraphFacts('case-1', 'what happened at the bank?', [], ranked)).toEqual([]);
    expect((await collectGraphFacts('case-1', 'who is the key person?', [], ranked))[0]!.text).toContain('Ravi, Meena');
  });
});
