import { describe, expect, it } from 'bun:test';
import { MOST_PEOPLE, pinnedScope } from './case-scope.js';

const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `p${index}` }));
type Question = { take?: number; where: { AND?: [{ id: { in: string[] } }, Record<string, unknown>] } };
/** Everybody of the case first. Every later question is one way of being used elsewhere. */
const database = (everybody: Array<{ id: string }>, usedElsewhere: Record<string, string[]> = {}) => {
  const asked: Question[] = [];
  const findMany = async (question: Question) => {
    asked.push(question);
    if (!question.where.AND) return everybody;
    const [among, use] = question.where.AND;
    return (usedElsewhere[Object.keys(use)[0]!] ?? []).filter((id) => among.id.in.includes(id)).map((id) => ({ id }));
  };
  return { db: { person: { findMany } } as never, asked };
};

describe('the people of a case, looked up once', () => {
  it('are named by their ids in everything that is counted afterwards', async () => {
    const { db } = database(rows(3));
    const scope = await pinnedScope(db, 'case-1');
    expect(scope.people).toEqual({ id: { in: ['p0', 'p1', 'p2'] } });
    expect(scope.ownPeople).toEqual(scope.people);
    expect(scope.ownOwnerships).toEqual({ OR: [{ person: scope.ownPeople }, { sourceEvidence: scope.ownFiles }] });
  });

  it('stay when one single use by another case is found, whichever it is', async () => {
    const { db, asked } = database(rows(4), { coOccurrencesAsB: ['p1'], mergedFrom: ['p3', 'p9'] });
    const scope = await pinnedScope(db, 'case-1');
    expect(scope.ownPeople).toEqual({ id: { in: ['p0', 'p2'] } });
    // Each way is a statement of its own, and only about people of this case.
    const uses = asked.slice(1).map(({ where }) => Object.keys(where.AND![1])[0]);
    expect(uses.filter((use) => use === 'mergedInto')).toHaveLength(4);
    expect(new Set(uses)).toEqual(new Set([
      'caseLinks', 'mentions', 'nameReadings', 'faceEmbeddings', 'mergedInto', 'mergedFrom',
      'coOccurrencesAsA', 'coOccurrencesAsB', 'ownershipClaims', 'associationsAsA', 'associationsAsB',
    ]));
    expect(asked.slice(1).every(({ where }) => where.AND![0].id.in.length === 4)).toBe(true);
  });

  it('asks nothing more about a case that names nobody', async () => {
    const { db, asked } = database([]);
    const scope = await pinnedScope(db, 'case-1');
    expect(scope.ownPeople).toEqual({ id: { in: [] } });
    expect(asked).toHaveLength(1);
  });

  it('refuses a case with more people than one statement can name, and counts nothing', async () => {
    const { db, asked } = database(rows(MOST_PEOPLE + 1));
    const answer = await pinnedScope(db, 'case-1').then(() => 'made', (error: { statusCode?: number }) => error.statusCode);
    expect(answer).toBe(409);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.take).toBe(MOST_PEOPLE + 1);
  });
});
