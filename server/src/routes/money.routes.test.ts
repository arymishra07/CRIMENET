import { describe, expect, mock, test } from 'bun:test';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';

let warrantCases: string[] = [];
const allow = (_req: Request, _res: Response, next: NextFunction) => next();

mock.module('../middleware/require-auth.middleware.js', () => ({ requireAuth: allow }));
mock.module('../auth/case-access.service.js', () => ({ requireCaseAccess: async () => {} }));
mock.module('../ledger/warrant-verification.service.js', () => ({
  requireWarrantAccess: async (caseId: string) => void warrantCases.push(caseId),
}));
mock.module('../controllers/money.controller.js', () => {
  const ok = (_req: Request, res: Response) => void res.status(200).json({});
  return { moneyController: { trailSearch: ok, muleScore: ok, upiGraph: ok, watchList: ok } };
});

mock.module('../controllers/transfer-list.controller.js', () => {
  const ok = (_req: Request, res: Response) => void res.status(200).json({});
  return { getAccounts: ok, getTransfers: ok, downloadTransfers: ok };
});

const { moneyRouter } = await import('./money.routes.js');

describe('watch list export', () => {
  test('checks the warrant of the case being exported, whatever the body says', async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      Object.assign(req, { session: { user: { id: 'u1', role: 'SUPERVISOR', policeStationId: 's1' } } });
      next();
    });
    app.use('/api/cases/:id/money', moneyRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address() as { port: number };

    try {
      for (const body of [{ accountIds: ['a'], caseId: 'case-with-warrant' }, { accountIds: ['a'] }]) {
        const res = await fetch(`http://127.0.0.1:${port}/api/cases/case-exported/money/watch-list`, {
          method: 'POST',
          // A new connection each time: on Linux, Bun sometimes resets a reused one before the
          // request reaches the route, which failed this test about one run in five.
          headers: { 'Content-Type': 'application/json', Connection: 'close' },
          body: JSON.stringify(body),
        });
        expect(res.status).toBe(200);
      }
      expect(warrantCases).toEqual(['case-exported', 'case-exported']);
    } finally {
      server.close();
    }
  });
});
