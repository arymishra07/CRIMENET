/**
 * Every route by every designation. What is expected stands in fixtures/routes-by-role.txt, written from the approved
 * rules and not from the policy: a route or a grant that is not in that list fails here.
 */
import { afterAll, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeSession, serve } from './helpers/http.js';

let session: ReturnType<typeof fakeSession> | null = null;
const rows = new Proxy({}, { get: () => async () => null });
/** Every case is one of another station that nobody here works on. */
const cases = new Proxy({}, { get: (_target, name) => async () => (name === 'findUnique' ? { id: 'c', policeStationId: 'ps-2', classification: 'ROUTINE' } : null) });
mock.module('../src/lib/db.js', () => ({
  default: new Proxy({}, {
    get: (_target, name: string) => {
      if (name === 'then') return undefined;
      if (name.startsWith('$')) return async () => [];
      return name === 'case' ? cases : rows;
    },
  }),
}));
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async () => {};
  return { audit: { record, recordRead: record }, logAuditAction: record, getAuditLogs: async () => ({}) };
});

const { hasPermission, POLICY_MATRIX, Role } = await import('../src/auth/policy/index.js');
const { Role: StoredRole } = await import('../src/generated/prisma/enums.js');
const { registerRoutes } = await import('../src/routes/index.js');
const { getRegisteredRoutes } = await import('../src/utils/route-registry.js');

const ROLES = Object.values(Role);
const TEN = ['ADMIN', 'ANALYST', 'AUDIT_LOGGER', 'CYBER_SECURITY_HEAD', 'FORENSIC_EXPERT', 'INSPECTOR', 'PROSECUTOR', 'STATION_HEAD', 'SUPERVISOR', 'UPLOADER'];

const expected = new Map<string, string[]>();
let current: string[] = [];
for (const line of readFileSync(join(import.meta.dir, 'fixtures', 'routes-by-role.txt'), 'utf8').split(/\r?\n/)) {
  if (!line || line.startsWith('#')) continue;
  if (line.startsWith('  ')) expected.set(line.trim(), current);
  else current = line.split(' ').sort();
}

const routes = getRegisteredRoutes(registerRoutes);
/** Somebody else's thread is "not found" to everyone, and that is looked at first. */
const HIDDEN = ['GET /api/threads/:id/messages', 'DELETE /api/threads/:id'];
const refused = (name: string, status: number) => status === 403 || (status === 404 && HIDDEN.includes(name));
const nameOf = (route: { method: string; path: string }) => `${route.method} ${route.path}`;
const mounts: Array<[string, never]> = [];
registerRoutes({ use: (path: string, router: never) => mounts.push([path, router]) } as never);
const server = serve(mounts);
afterAll(() => server.close());

const call = async (route: { method: string; path: string }) => {
  const res = await fetch(`${server.url}${route.path.replace(/:(\w+)/g, 'cmfixture0000000000000001')}`, {
    method: route.method,
    ...(route.method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, body: '{}' }),
  });
  return { status: res.status, text: await res.text() };
};

describe('every route by every designation', () => {
  it('knows ten designations, the same in the policy and in the database', () => {
    expect([...ROLES].sort() as string[]).toEqual(TEN);
    expect(Object.keys(POLICY_MATRIX).sort()).toEqual(TEN);
    expect(Object.values(StoredRole).sort() as string[]).toEqual(TEN);
  });

  it('is written down, and nothing is written down that is gone', () => {
    expect(routes.map(nameOf).filter((name) => !expected.has(name))).toEqual([]);
    expect([...expected.keys()].filter((name) => !routes.some((route) => nameOf(route) === name))).toEqual([]);
  });

  for (const role of TEN) {
    it(`${role} holds the permission of exactly the routes in the list`, () => {
      const wrong = routes.flatMap((route) => {
        const who = expected.get(nameOf(route)) ?? [];
        if (who[0] === '*') return route.permission ? [`${nameOf(route)} asks for ${route.permission}`] : [];
        const [resource, action] = (route.permission ?? ':').split(':') as [never, never];
        const may = hasPermission(role as never, resource, action);
        return may === who.includes(role) ? [] : [`${nameOf(route)}: ${may ? 'may, should not' : 'may not, should'}`];
      });
      expect(wrong).toEqual([]);
    });

    it(`${role} is refused by the server on every other route`, async () => {
      session = fakeSession({ id: `an-${role}`, role, policeStationId: 'ps-1' });
      const wrong: string[] = [];
      for (const route of routes) {
        const who = expected.get(nameOf(route)) ?? [];
        if (who[0] === '*' || who.includes(role)) continue;
        const { status } = await call(route);
        if (!refused(nameOf(route), status)) wrong.push(`${nameOf(route)}: ${status}`);
      }
      expect(wrong).toEqual([]);
    }, 20_000);
  }

  it('a designation nobody knows, or none, gets nothing', async () => {
    const guarded = routes.filter((route) => route.permission);
    for (const role of ['CONSTABLE', '']) {
      session = fakeSession({ id: `no-${role}`, role });
      const wrong: string[] = [];
      for (const route of guarded) if (!refused(nameOf(route), (await call(route)).status)) wrong.push(nameOf(route));
      expect([role, wrong]).toEqual([role, []]);
    }
    expect(hasPermission('CONSTABLE' as never, 'case', 'read')).toBeFalse();
  }, 20_000);

  it('nobody gets in without signing in', async () => {
    session = null;
    const wrong: string[] = [];
    for (const route of routes.filter((r) => r.permission)) if ((await call(route)).status !== 401) wrong.push(nameOf(route));
    expect(wrong).toEqual([]);
  }, 20_000);
});
