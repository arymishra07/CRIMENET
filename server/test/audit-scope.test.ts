/** A supervisor's policy says "own station" for the audit log. This holds the log, its lists and its live feed to that. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession, serve } from './helpers/http.js';

let session: any = null;
const queries: Array<{ call: string; where: any }> = [];
const noted = (call: string, result: unknown) => async ({ where }: any = {}) => (queries.push({ call, where }), result);

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    auditLog: {
      findMany: noted('list', []), count: noted('count', 0), groupBy: noted('busiest', []),
      findFirst: async () => null, create: async () => ({}),
    },
    case: { findMany: async ({ where }: any) => (where.OR[0].policeStationId === 'ps-1' ? [{ id: 'case-1' }] : []) },
    caseAssignment: { findMany: async () => [] },
    breakGlassGrant: { findMany: async () => [], count: async () => 0 },
    securityAlert: { count: async () => 0 },
    user: { findMany: async () => [] },
    session: { deleteMany: async () => ({ count: 0 }) },
    $queryRaw: async () => [],
    $transaction: async (work: any) => work({ $executeRaw: async () => 0, auditLog: { findFirst: async () => null, create: async () => ({}) } }),
  },
}));

const { auditRouter } = await import('../src/routes/audit.routes.js');
const server = serve([['/api/audit', auditRouter]]);
afterAll(() => server.close());
const get = (path: string) => fetch(`${server.url}/api/audit${path}`);
const OWN_STATION = { OR: [{ caseId: { in: ['case-1'] } }, { caseId: null, user: { policeStationId: 'ps-1' } }] };

beforeEach(() => {
  queries.length = 0;
  session = fakeSession({ id: 'sup', role: 'SUPERVISOR', policeStationId: 'ps-1' });
});

describe('the audit log of a supervisor', () => {
  it('has entries about cases they may see and about their own officers, and no others', async () => {
    expect((await get('/?action=RAG_QUERY&userId=someone')).status).toBe(200);
    expect(queries).toEqual([
      { call: 'count', where: { AND: [OWN_STATION, { action: 'RAG_QUERY', userId: 'someone' }] } },
      { call: 'list', where: { AND: [OWN_STATION, { action: 'RAG_QUERY', userId: 'someone' }] } },
    ]);
  });

  it('names only those people and cases as busiest', async () => {
    expect((await get('/stats')).status).toBe(200);
    const busiest = queries.filter(({ call }) => call === 'busiest');
    expect(busiest).toHaveLength(2);
    for (const { where } of busiest) expect(where.AND[0]).toEqual(OWN_STATION);
  });

  it('is whole for the administrator and the audit officer', async () => {
    for (const role of ['ADMIN', 'AUDIT_LOGGER']) {
      queries.length = 0;
      session = fakeSession({ id: role, role });
      await get('/');
      expect(queries[0]!.where).toEqual({ AND: [{}, {}] });
    }
  });
});

describe('the live feed', () => {
  it('keeps to the same entries and stops when the session is ended', async () => {
    const response = await get('/tail');
    const reader = response.body!.getReader();
    await reader.read();
    expect(queries[0]!.where).toEqual({ AND: [OWN_STATION, {}] });

    session = null;
    const { done } = await reader.read();
    expect(done).toBeTrue();
  }, 10_000);

  it('stops when the session has been idle too long: watching is not activity', async () => {
    const response = await get('/tail');
    const reader = response.body!.getReader();
    await reader.read();
    session.session.updatedAt = new Date(Date.now() - 31 * 60_000);
    expect((await reader.read()).done).toBeTrue();
  }, 10_000);
});
