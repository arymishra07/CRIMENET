/** GET /api/map/incidents: real case locations, limited to the cases the caller may open. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from './helpers/http.js';

let session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
let query: Record<string, unknown> | undefined;
let counted: unknown;
const audits: Array<Record<string, unknown>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: {
      // Two cases of this officer have no place.
      count: async (args: { where: unknown }) => {
        counted = args.where;
        return 2;
      },
      aggregate: async () => ({ _min: { occurredAt: new Date('2024-02-01T10:00:00.000Z') }, _max: { occurredAt: new Date('2026-12-01T10:00:00.000Z') } }),
      findMany: async (args: Record<string, unknown>) => {
        query = args;
        return [{
          id: 'case-1', firNumber: '12', firYear: 2026, offenseType: 'THEFT', status: 'OPEN',
          latitude: 28.6, longitude: 77.2, occurredAt: new Date('2026-12-01T10:00:00.000Z'),
        }];
      },
    },
    caseAssignment: { findMany: async () => [{ caseId: 'case-1' }] },
    breakGlassGrant: { findMany: async () => [] },
  },
}));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));

const { serve } = await import('./helpers/http.js');
const { mapRouter } = await import('../src/routes/map.routes.js');
const { sensitiveMaskMiddleware } = await import('../src/sensitive/mask.middleware.js');
const server = serve([['/api', sensitiveMaskMiddleware as never], ['/api/map', mapRouter]]);
afterAll(() => server.close());

const get = (qs = '') => fetch(`${server.url}/api/map/incidents${qs}`);

beforeEach(() => {
  session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
  query = undefined;
  audits.length = 0;
});

describe('GET /api/map/incidents', () => {
  it('returns located cases in the shape the map reads, and audits the read', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toEqual({
      incidents: [{
        id: 'case-1', caseId: 'case-1', caseNumber: '12/2026', offenseType: 'THEFT', status: 'OPEN',
        lat: 28.6, lng: 77.2, occurredAt: '2026-12-01T10:00:00.000Z',
      }],
      total: 1,
      withoutPlace: 2,
      // Whatever period is asked for: the map opens on all of it.
      span: { first: '2024-02-01T10:00:00.000Z', last: '2026-12-01T10:00:00.000Z' },
    });
    // Only cases this officer may open are counted.
    expect((counted as { AND: unknown[] }).AND[0]).toEqual({ id: { in: ['case-1'] } });
    expect(audits.some((a) => a.action === 'READ' && a.resourceType === 'map_incidents')).toBeTrue();
  });

  it('applies the caller’s case scope before the filters', async () => {
    await get('?from=2026-11-01T00:00:00.000Z&to=2026-12-31T00:00:00.000Z&offenseType=THEFT&jurisdictionId=ps-9');
    const where = query?.where as { AND: Array<Record<string, unknown>> };
    expect(where.AND[0]).toEqual({ id: { in: ['case-1'] } });
    expect(where.AND[1]).toEqual({
      latitude: { not: null },
      longitude: { not: null },
      occurredAt: { gte: new Date('2026-11-01T00:00:00.000Z'), lte: new Date('2026-12-31T00:00:00.000Z') },
      offenseType: 'THEFT',
      policeStationId: 'ps-9',
    });
  });

  it('looks at one case only when asked, and still only inside the scope', async () => {
    await get('?caseId=case-9');
    expect((query?.where as { AND: unknown[] }).AND).toContainEqual({ id: 'case-9' });
    expect((query?.where as { AND: unknown[] }).AND[0]).toEqual({ id: { in: ['case-1'] } });
  });

  it('rejects a bad date and a role without map access', async () => {
    expect((await get('?from=yesterday')).status).toBe(400);
    session = fakeSession({ id: 'aud-1', role: 'AUDIT_LOGGER' });
    expect((await get()).status).toBe(403);
    expect(query).toBeUndefined();
  });
});
