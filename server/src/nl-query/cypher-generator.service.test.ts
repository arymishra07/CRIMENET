// @ts-nocheck
import { describe, it, expect, mock } from 'bun:test';

process.env.OPENAI_API_KEY = 'test-key';
process.env.INTERNAL_SERVICE_KEY = 'test'.repeat(8);
process.env.GATEWAY_SECRET_TOKEN = 'test';

const mockPrisma = {
  person: {
    findMany: mock(() => Promise.resolve([]))
  }
};

mock.module('../lib/db.js', () => ({
  default: mockPrisma
}));

import { validateCypherString, resolveMentionsInCase } from './cypher-generator.service.js';

describe('validateCypherString (compat wrapper over validateCypher)', () => {
  it('accepts valid read-only cypher with caseId', () => {
    expect(() => validateCypherString("MATCH (p:Person)-[r:CALLED]->(p2:Phone) WHERE r.caseId = $caseId RETURN p")).not.toThrow();
  });

  it('rejects query missing $caseId when crossCase is not allowed', () => {
    expect(() => validateCypherString("MATCH (p:Person) RETURN p LIMIT 10", false)).toThrow(/caseId/i);
  });

  it('accepts query missing $caseId when crossCase is explicitly allowed', () => {
    expect(() => validateCypherString("MATCH (p:Person) RETURN p LIMIT 10", true)).not.toThrow();
  });

  it('rejects write clauses', () => {
    expect(() => validateCypherString("MATCH (p:Person) WHERE p.id = $caseId DELETE p RETURN p")).toThrow(/DELETE/i);
    expect(() => validateCypherString("CREATE (p:Person) WHERE r.caseId = $caseId RETURN p")).toThrow(/CREATE/i);
  });

  it('does NOT reject unknown labels (label-regex denylist removed in P16)', () => {
    // Previously rejected as "unknown schema element"; now allowed — the tokenizer
    // approach only checks forbidden write operations, not label names.
    expect(() => validateCypherString("MATCH (a:UnknownLabel)-[r]->(b) WHERE r.caseId = $caseId RETURN a")).not.toThrow();
  });

  it('allows time literal that used to cause false positives', () => {
    const cypher = "MATCH (p:Person)-[r:CALLED]->(q) WHERE r.caseId = $caseId AND r.occurredAt > datetime('2026-03-04T22:30:00') RETURN p LIMIT 10";
    expect(() => validateCypherString(cypher)).not.toThrow();
  });
});

describe('resolveMentionsInCase', () => {
  it('resolves exact match alias correctly', async () => {
    mockPrisma.person.findMany.mockResolvedValue([
      { id: 'person-1', fullName: 'Robert Smith', aliases: ['Bob Smith'] }
    ] as any);

    const res = await resolveMentionsInCase("Give me links to Bob Smith", "case-1");
    expect(res.clarificationNeeded).toBeUndefined();
    expect(res.resolved).toHaveLength(1);
    expect(res.resolved[0].personId).toBe('person-1');
    expect(res.resolved[0].mention).toBe('Bob Smith');
  });

  it('resolves phonetic variant spelling correctly', async () => {
    mockPrisma.person.findMany.mockResolvedValue([
      { id: 'person-2', fullName: 'Rahul Kumar', aliases: [] }
    ] as any);

    const res = await resolveMentionsInCase("Who called Raahul Kumar?", "case-1");
    expect(res.clarificationNeeded).toBeUndefined();
    expect(res.resolved).toHaveLength(1);
    expect(res.resolved[0].personId).toBe('person-2');
    expect(res.resolved[0].mention).toBe('Raahul Kumar');
  });

  it('triggers clarification for ambiguous names', async () => {
    mockPrisma.person.findMany.mockResolvedValue([
      { id: 'person-3', fullName: 'John Doe', aliases: [] },
      { id: 'person-4', fullName: 'John Doe', aliases: ['Jon Doe'] }
    ] as any);

    const res = await resolveMentionsInCase("Give me connections for John Doe", "case-1");
    expect(res.resolved).toHaveLength(0);
    expect(res.clarificationNeeded).toContain("I found 2 people matching 'John Doe' in this case");
  });

  const twoRavis = [
    { id: 'ravi-1', fullName: 'Ravi Kumar', aliases: [], caseLinks: [{ role: 'SUSPECT' }], mentions: [{ evidenceFile: { originalFileName: 'fir.pdf' } }] },
    { id: 'ravi-2', fullName: 'Ravi Kumar', aliases: [], caseLinks: [{ role: 'WITNESS' }], mentions: [] },
  ];

  it('tells people of one name apart, and answers about the one picked', async () => {
    mockPrisma.person.findMany.mockResolvedValue(twoRavis as any);
    const asked = await resolveMentionsInCase('Did Ravi Kumar call anyone?', 'case-1');
    expect(asked.choices).toEqual([
      { personId: 'ravi-1', label: 'Ravi Kumar (suspect, named in fir.pdf)' },
      { personId: 'ravi-2', label: 'Ravi Kumar (witness)' },
    ]);

    const picked = await resolveMentionsInCase('Did Ravi Kumar call anyone?', 'case-1', ['ravi-2']);
    expect(picked.clarificationNeeded).toBeUndefined();
    expect(picked.resolved).toEqual([{ mention: 'Ravi Kumar', personId: 'ravi-2', picked: 'Ravi Kumar (witness)' }]);
  });

  it('ignores a pick that is not a person of the case', async () => {
    mockPrisma.person.findMany.mockResolvedValue(twoRavis as any);
    expect((await resolveMentionsInCase('Did Ravi Kumar call?', 'case-1', ['stranger'])).choices).toHaveLength(2);
  });

  it('asks which one when only a first name is given, but not when the full name is', async () => {
    mockPrisma.person.findMany.mockResolvedValue([
      { id: 'a', fullName: 'Ravi Kumar', aliases: [] },
      { id: 'b', fullName: 'Ravi Sharma', aliases: [] },
      { id: 'c', fullName: 'Ravi', aliases: ['Chhotu'] },
    ] as any);
    expect((await resolveMentionsInCase('Where does Chhotu live?', 'case-1')).resolved[0]?.personId).toBe('c');
    expect((await resolveMentionsInCase('Where was Ravi Sharma?', 'case-1')).resolved[0]?.personId).toBe('b');
    mockPrisma.person.findMany.mockResolvedValue([
      { id: 'a', fullName: 'Ravi Kumar', aliases: [] },
      { id: 'b', fullName: 'Ravi Sharma', aliases: [] },
    ] as any);
    expect((await resolveMentionsInCase('Where was Ravi?', 'case-1')).choices).toHaveLength(2);
  });

  it('is not held up by a capitalised word that only sounds like some names', async () => {
    mockPrisma.person.findMany.mockResolvedValue([
      { id: 'a', fullName: 'Bunk', aliases: [] },
      { id: 'b', fullName: 'Benic', aliases: [] },
    ] as any);
    const res = await resolveMentionsInCase('What does the Bank record say?', 'case-1');
    expect(res.clarificationNeeded).toBeUndefined();
  });

  it('does not treat sentence-initial verbs as person names', async () => {
    mockPrisma.person.findMany.mockResolvedValue([]);

    const res = await resolveMentionsInCase("Show me all connections", "case-1");
    // "Show" is a stopword — should not be resolved as a person
    expect(res.resolved).toHaveLength(0);
    expect(res.clarificationNeeded).toBeUndefined();
  });
});
