/** What /metrics gives away: numbers and fixed words, never an address that was asked for. */
import { afterAll, describe, expect, it, mock } from 'bun:test';
import express from 'express';

let database: 'up' | 'down' = 'up';
const group = (rows: unknown[]) => async () => {
  if (database === 'down') throw new Error('connect ECONNREFUSED postgres:5432');
  return rows;
};
mock.module('../src/lib/db.js', () => ({
  default: {
    outboxEvent: { groupBy: group([{ status: 'FAILED', _count: 2 }]), aggregate: async () => ({ _min: { availableAt: new Date(Date.now() - 90_000) } }) },
    evidenceFile: {
      groupBy: ({ by }: { by: string[] }) => group([{ [by[0]!]: by[0] === 'scanStatus' ? null : 'FAILED', _count: 3 }])(),
    },
    securityAlert: { groupBy: group([{ severity: 'HIGH', _count: 1 }]) },
  },
}));
const { metricsHandler, telemetryMiddleware } = await import('../src/ops/telemetry.js');

const app = express();
app.use(telemetryMiddleware);
const router = express.Router();
router.get('/:caseId/files', (_req, res) => void res.json({}));
app.use('/api/cases', router);
app.get('/metrics', metricsHandler);
const server = app.listen(0);
const address = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
afterAll(() => void server.close());
const metrics = async () => (await fetch(`${address}/metrics`)).text();

describe('operational metrics', () => {
  it('name the route and not the case, also when no route was found', async () => {
    await fetch(`${address}/api/cases/case-4711/files`);
    await fetch(`${address}/api/cases/case-4711/secret-name.pdf`);
    await fetch(`${address}/api/cases/case-4711/other`, { headers: { traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01' } });
    const text = await metrics();
    expect(text).toContain('route="/:caseId/files"');
    expect(text).toContain('route="none",status_code="404"');
    expect(text).not.toContain('4711');
    expect(text).not.toContain('secret-name');
  });

  it('count the work that waits or is stuck', async () => {
    const text = await metrics();
    expect(text).toContain('crimenet_work{what="job_not_sent",state="FAILED"} 2');
    expect(text).toMatch(/crimenet_work\{what="job_overdue_seconds",state="PENDING"\} 9\d/);
    expect(text).toContain('crimenet_work{what="file_scan",state="PENDING_SCAN"} 3');
    expect(text).toContain('crimenet_work{what="alert_open",state="HIGH"} 1');
    expect(text).toContain('crimenet_work_known 1');
  });

  it('say so when the database does not answer, and keep no old number', async () => {
    database = 'down';
    const text = await metrics();
    expect(text).toContain('crimenet_work_known 0');
    expect(text).not.toContain('crimenet_work{');
    expect(text).toContain('audit_chain_verification_status -1');
  });

  it('list nothing that is never recorded, because its 0 would read as "all is well"', async () => {
    expect(await metrics()).not.toMatch(/inngest_queue_depth|ledger_sync_lag|mfa_bypass|reconciler_failures/);
  });
});
