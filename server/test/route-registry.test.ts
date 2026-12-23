import { describe, it, expect } from 'bun:test';
import { registerRoutes } from '../src/routes/index.js';
import { getRegisteredRoutes } from '../src/utils/route-registry.js';

/** No wrapper here because the handler, or the service under it, writes a fuller entry itself. */
const RECORDS_ITS_OWN = [
  'GET /api/dashboard/summary',
  'POST /api/users/:id/suspend',
  'POST /api/users/:id/restore',
  'POST /api/users/:id/end-sessions',
  'POST /api/users/:id/reset-second-factor',
  'POST /api/users/demand-new-authenticator',
  'POST /api/cases/:caseId/team',
  'DELETE /api/cases/:caseId/team/:userId',
  'GET /api/cases/:caseId/cdr/numbers',
  'GET /api/cases/:caseId/cdr/calls',
  'GET /api/cases/:caseId/cdr/calls/download',
  'GET /api/cases/:caseId/cdr/cells',
  'POST /api/cases/:caseId/cdr/daily-calls',
  'POST /api/cases/:caseId/cdr/common-numbers',
  'POST /api/cases/:caseId/cdr/top-contacts',
  'POST /api/cases/:caseId/cdr/first-last',
  'POST /api/cases/:caseId/cdr/imei-imsi',
  'POST /api/cases/:caseId/cdr/tower-dump',
  'POST /api/cases/:caseId/cdr/location-trail',
  'POST /api/cases/:caseId/cdr/conference-calls',
  'POST /api/cases/:caseId/cdr/follow-up-calls',
  'POST /api/cases/:caseId/cdr/activity-heatmap',
  'POST /api/cases/:caseId/cdr/burst-detection',
  'POST /api/cases/:caseId/cdr/roaming-periods',
  'POST /api/cases/:caseId/cdr/towers/import',
  'GET /api/cases/:id/money/accounts',
  'GET /api/cases/:id/money/transfers',
  'GET /api/cases/:id/money/transfers/download',
  'POST /api/cases/:id/money/trail',
  'POST /api/cases/:id/money/mule-score',
  'GET /api/cases/:id/money/upi-graph',
  'POST /api/cases/:id/money/watch-list',
  'POST /api/faces/search',
  'POST /api/audit/snapshot',
  'POST /api/unmask',
  'POST /api/people/links/:linkId/protection',
  'POST /api/erasure/request',
  'POST /api/erasure/:id/execute',
  'GET /api/cases/:caseId/threads',
  'GET /api/cases/:caseId/journal',
  'POST /api/cases/:caseId/facts',
  'GET /api/threads/:id/messages',
  'DELETE /api/threads/:id',
  'POST /api/facts/:id/:action',
  'POST /api/inquiries',
  'POST /api/search/cross-scope',
  'POST /api/access-requests',
  'GET /api/access-requests',
  'POST /api/access-requests/:id/items/:itemId/decide',
  'POST /api/access-requests/:id/withdraw',
  'DELETE /api/access-requests/grants/:id',
  'POST /api/dlp/tripwires',
  'DELETE /api/dlp/tripwires/:id',
  'POST /api/insider/admin/personnel-events',
  'POST /api/insider/acknowledge-notice',
  'GET /api/insider/heatmap',
  'GET /api/insider/alerts',
  // One recording has hundreds of parts; its start, its end and every 403 have their own entry.
  'PUT /api/evidence/uploads/:uploadId/parts/:number',
  'POST /api/me/not-me',
];

/** Holds no case data: service health, the caller's own settings and limits, reference lists. */
const NOT_CASE_DATA = [
  'GET /healthz',
  'GET /readyz',
  'GET /api/health/ready',
  'POST /api/me/activity',
  'GET /api/me/permissions',
  'GET /api/me/last-sign-in',
  'GET /api/me/preferences',
  'PUT /api/me/preferences',
  'GET /api/playbooks',
  'POST /api/playbooks',
  'GET /api/offences',
  'POST /api/telemetry',
  'GET /api/dlp/budget',
  'GET /api/dlp/devices',
  'POST /api/dlp/devices',
  'DELETE /api/dlp/devices/:id',
  'GET /api/access-requests/grants/mine',
  'GET /api/cases/:caseId/team/candidates',
];

/** No role is asked for: health, the caller's own things, or a request signed by another system. */
const NO_ROLE_CHECK = [
  'GET /healthz',
  'GET /readyz',
  'GET /api/health/ready',
  'POST /api/me/activity',
  'GET /api/me/permissions',
  'GET /api/me/last-sign-in',
  'GET /api/me/preferences',
  'PUT /api/me/preferences',
  'GET /api/playbooks',
  'POST /api/playbooks',
  'GET /api/dlp/budget',
  'GET /api/dlp/devices',
  'POST /api/me/not-me',
  'POST /api/dlp/devices',
  'DELETE /api/dlp/devices/:id',
  'POST /api/insider/acknowledge-notice',
  'POST /api/telemetry',
  // Counts only the caller's own assignments.
  'GET /api/dashboard/summary',
  // Sent by the personnel system; the handler checks its signature.
  'POST /api/insider/admin/personnel-events',
];

describe('Route Registry', () => {
  const routes = getRegisteredRoutes(registerRoutes);
  const name = (r: { method: string; path: string }) => `${r.method} ${r.path}`;

  it('sees the mounted routes', () => {
    expect(routes.length).toBeGreaterThan(100);
    expect(routes.map(name)).toContain('GET /api/cases/:id');
  });

  it('every route that touches case data has an audit tag or records its own entry', () => {
    const listed = new Set([...RECORDS_ITS_OWN, ...NOT_CASE_DATA]);
    expect(routes.filter((r) => !r.hasAudit && !listed.has(name(r))).map(name)).toEqual([]);
  });

  it('lists no route that is gone or has since been tagged', () => {
    const untagged = new Set(routes.filter((r) => !r.hasAudit).map(name));
    expect([...RECORDS_ITS_OWN, ...NOT_CASE_DATA].filter((entry) => !untagged.has(entry))).toEqual([]);
  });

  it('checks the role before the handler on every other route', () => {
    const open = routes.filter((r) => !r.permission).map(name);
    expect(open.sort()).toEqual([...NO_ROLE_CHECK].sort());
  });
});
