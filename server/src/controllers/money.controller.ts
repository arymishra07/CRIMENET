import type { Request, Response } from 'express';
import { AppResponse } from '../types/app-response.js';
import { AppError } from '../types/app-error.js';
import { TrailSearchRequestSchema, MuleScoreRequestSchema, WatchListRequestSchema } from '../money/money.schemas.js';
import { findMoneyTrails } from '../money/trail-search.service.js';
import { scoreMuleAccount } from '../money/mule-score.service.js';
import { buildUpiGraph } from '../money/upi-graph.service.js';
import { generateWatchList } from '../money/watch-list.service.js';
import { audit } from '../audit/audit.service.js';

export const moneyController = {
  async trailSearch(req: Request, res: Response) {
    const caseId = req.params.id as string;
    if (!caseId) throw AppError.badRequest(400, 'caseId is required');

    const opts = TrailSearchRequestSchema.parse(req.body);
    const trails = await findMoneyTrails(caseId, opts);

    await audit.recordRead({
      action: 'MONEY_TRAIL_QUERY',
      actorType: 'USER',
      outcome: 'SUCCESS',
      caseId,
      resourceType: 'BankAccount',
      resourceId: opts.fromAccountId,
      metadata: { maxDepth: opts.maxDepth }
    });

    return AppResponse.ok(res, 'Money trails retrieved', trails);
  },

  async muleScore(req: Request, res: Response) {
    const caseId = req.params.id as string;
    if (!caseId) throw AppError.badRequest(400, 'caseId is required');

    const opts = MuleScoreRequestSchema.parse(req.body);
    const score = await scoreMuleAccount(caseId, opts);

    await audit.recordRead({
      action: 'READ',
      actorType: 'USER',
      outcome: 'SUCCESS',
      caseId,
      resourceType: 'BankAccount',
      resourceId: opts.accountId,
    });

    return AppResponse.ok(res, 'Mule score calculated', score);
  },

  async upiGraph(req: Request, res: Response) {
    const caseId = req.params.id as string;
    if (!caseId) throw AppError.badRequest(400, 'caseId is required');

    const graph = await buildUpiGraph(caseId);

    await audit.recordRead({
      action: 'GRAPH_QUERY',
      actorType: 'USER',
      outcome: 'SUCCESS',
      caseId,
      resourceType: 'Case',
      resourceId: caseId,
    });

    return AppResponse.ok(res, 'UPI graph generated', graph);
  },

  async watchList(req: Request, res: Response) {
    const caseId = req.params.id as string;
    if (!caseId) throw AppError.badRequest(400, 'caseId is required');

    const opts = WatchListRequestSchema.parse(req.body);
    const sessionUser = (req as any).session?.user as Record<string, unknown> | undefined;
    const exporterName = (sessionUser?.['name'] as string) || 'Authorized Officer';

    const result = await generateWatchList(caseId, opts.accountIds, exporterName);

    await audit.record({
      action: 'EXPORT',
      actorType: 'USER',
      outcome: 'SUCCESS',
      caseId,
      resourceType: 'BankAccount',
      metadata: { accountIds: opts.accountIds }
    });

    return AppResponse.ok(res, 'Watch list generated', result);
  }
};
