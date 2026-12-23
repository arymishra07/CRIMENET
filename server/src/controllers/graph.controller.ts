import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppResponse } from '../types/app-response.js';
import { AppError } from '../types/app-error.js';
import prisma from '../lib/db.js';
import { inngest } from '../inngest/client.js';
import { graphAnswers } from '../graph/neo4j.client.js';
import {
  detectTransactionAnomalies,
} from '../graph/anomaly/anomaly-detection.service.js';
import {
  explainCentrality,
  explainCommunity,
  explainFrequencyAnomaly,
  explainLinkPrediction,
  explainTransactionAnomaly,
} from '../explainability/graph-explainer.service.js';
import { loadCaseChart } from '../cases/case-chart.service.js';
import { loadCasePeople, stillHidden } from '../cases/case-entities.service.js';
import { shownNames } from '../sensitive/shown-names.js';

// ── Chart ────────────────────────────────────────────────────────────────────

export async function getChart(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  AppResponse.ok(res, 'Link chart loaded.', await loadCaseChart(caseId, await shownNames(req, caseId)));
}

/**
 * Analytics rows name people; a protected person's name must not travel with them. The graph holds no name for a
 * protected person, so for an officer who opened it the name comes from the record.
 */
async function withoutProtectedNames<T extends object>(req: Request, caseId: string, rows: T[]): Promise<T[]> {
  const people = await loadCasePeople(caseId);
  const hidden = stillHidden(people, await shownNames(req, caseId));
  const names = new Map(people.links.map((link) => [link.personId, link.person.fullName]));
  const nameOf = (id: string) => (hidden.has(id) ? null : (names.get(id) ?? null));
  return rows.map((row) => {
    const record = row as Record<string, unknown>;
    const changed: Record<string, string | null> = {};
    for (const [idKey, nameKey] of [['personId', 'fullName'], ['node1Id', 'node1Name'], ['node2Id', 'node2Name']] as const) {
      const id = String(record[idKey]);
      if (people.protectedIds.has(id)) changed[nameKey] = nameOf(id);
      if (hidden.has(id)) changed.photoR2Key = null;
    }
    return { ...row, ...changed };
  });
}

/** An owner or a tie may be known from another case's file; that case's file is not named here. */
async function withOwnFiles<T extends { sourceEvidenceIds: string[] }>(caseId: string, rows: T[]): Promise<T[]> {
  const ids = [...new Set(rows.flatMap((row) => row.sourceEvidenceIds))];
  const own = await prisma.evidenceFile.findMany({ where: { id: { in: ids }, caseId }, select: { id: true } });
  const known = new Set(own.map((file) => file.id));
  return rows.map((row) => ({ ...row, sourceEvidenceIds: row.sourceEvidenceIds.filter((id) => known.has(id)) }));
}

// ── Analytics Polling Helper ──────────────────────────────────────────────────

async function getOrComputeAnalytics(caseId: string, kind: string, topK?: number) {
  const caseObj = await prisma.case.findUnique({ where: { id: caseId }, select: { graphVersion: true } });
  if (!caseObj) throw AppError.notFound(404, 'Case not found');

  const snapshot = await prisma.analyticsSnapshot.findUnique({
    where: { caseId_kind: { caseId, kind } }
  });

  if (snapshot && snapshot.graphVersion === caseObj.graphVersion) {
    return { ready: true, payload: snapshot.payload };
  }

  // Without the graph database the job can only fail, and the screen would say "being computed" for ever.
  if (!(await graphAnswers())) throw AppError.serviceUnavailable(503, 'This cannot be worked out just now: the graph database does not answer. Try again later.');

  // Trigger computation via Inngest
  await inngest.send({
    name: 'analytics.compute',
    data: { caseId, kind, graphVersion: caseObj.graphVersion, topK }
  });

  return { ready: false, status: 'computing' };
}

// ── Centrality ───────────────────────────────────────────────────────────────

export async function getCentrality(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  if (!caseId) throw AppError.badRequest(400, 'caseId is required');

  const analytics = await getOrComputeAnalytics(caseId, 'centrality');
  if (!analytics.ready) {
    AppResponse.accepted(res, 'Centrality computation started.', { status: 'computing' });
    return;
  }

  const rawResults = await withoutProtectedNames(req, caseId, analytics.payload as any[]);
  const personIds = rawResults.map((r) => r.personId);
  
  const persons = await prisma.person.findMany({
    where: { id: { in: personIds } },
    select: { id: true, photoR2Key: true },
  });
  const photoMap = new Map(persons.map((p) => [p.id, p.photoR2Key]));

  const results = rawResults.map((r) => {
    const explained = explainCentrality(r);
    return { ...explained, photoR2Key: r.photoR2Key === null ? null : photoMap.get(r.personId) };
  });
  
  AppResponse.ok(res, 'Centrality scores computed.', await withOwnFiles(caseId, results));
}

// ── Communities ──────────────────────────────────────────────────────────────

export async function getCommunities(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  if (!caseId) throw AppError.badRequest(400, 'caseId is required');

  const analytics = await getOrComputeAnalytics(caseId, 'community');
  if (!analytics.ready) {
    AppResponse.accepted(res, 'Community detection started.', { status: 'computing' });
    return;
  }

  const rawResults = await withoutProtectedNames(req, caseId, analytics.payload as any[]);
  
  // Compute community sizes for explanation
  const sizes = new Map<number, number>();
  for (const r of rawResults) {
    sizes.set(r.communityId, (sizes.get(r.communityId) || 0) + 1);
  }
  
  const results = rawResults.map(r => explainCommunity(r, sizes.get(r.communityId)!));
  
  AppResponse.ok(res, 'Communities detected.', await withOwnFiles(caseId, results));
}

// ── Link prediction ──────────────────────────────────────────────────────────

const topKSchema = z.coerce.number().int().min(1).max(100).default(10);

export async function getLinkPredictions(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  if (!caseId) throw AppError.badRequest(400, 'caseId is required');

  const topK = topKSchema.parse(req.query.topK);

  const analytics = await getOrComputeAnalytics(caseId, 'link-prediction', topK);
  if (!analytics.ready) {
    AppResponse.accepted(res, 'Link prediction started.', { status: 'computing' });
    return;
  }

  const rawResults = await withoutProtectedNames(req, caseId, analytics.payload as any[]);
  const results = rawResults.map(explainLinkPrediction);
  
  AppResponse.ok(res, 'Link predictions computed.', await withOwnFiles(caseId, results));
}

// ── Anomalies ────────────────────────────────────────────────────────────────

export async function getAnomalies(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  if (!caseId) throw AppError.badRequest(400, 'caseId is required');

  const { amounts, busyDays } = await detectTransactionAnomalies(caseId);
  AppResponse.ok(res, 'Anomalies detected.', {
    transactionAnomalies: amounts.map(explainTransactionAnomaly),
    frequencyAnomalies: busyDays.map(explainFrequencyAnomaly),
  });
}

// ── Edges ────────────────────────────────────────────────────────────────────

export async function getEdges(req: Request, res: Response): Promise<void> {
  const caseId = req.params.caseId as string;
  if (!caseId) throw AppError.badRequest(400, 'caseId is required');

  const callCursor = req.query.callCursor as string | undefined;
  const txnCursor = req.query.txnCursor as string | undefined;
  const limit = 50;

  const [callRecords, transactions] = await Promise.all([
    prisma.callRecord.findMany({
      where: { caseId },
      take: limit,
      skip: callCursor ? 1 : 0,
      cursor: callCursor ? { id: callCursor } : undefined,
      orderBy: { occurredAt: 'desc' },
    }),
    prisma.transaction.findMany({
      where: { caseId },
      take: limit,
      skip: txnCursor ? 1 : 0,
      cursor: txnCursor ? { id: txnCursor } : undefined,
      orderBy: { occurredAt: 'desc' },
    }),
  ]);

  const edges = [
    ...callRecords.map((cr) => ({
      id: cr.id,
      source: cr.callerPhoneId,
      target: cr.calleePhoneId,
      type: 'CALL',
      score: cr.confidenceScore,
      reliability: cr.reliability,
    })),
    ...transactions.map((t) => ({
      id: t.id,
      source: t.fromAccountId,
      target: t.toAccountId,
      type: 'TRANSACTION',
      score: t.confidenceScore,
      reliability: t.reliability,
    })),
  ];

  const nextCallCursor = callRecords.length === limit ? callRecords[limit - 1]?.id : undefined;
  const nextTxnCursor = transactions.length === limit ? transactions[limit - 1]?.id : undefined;

  AppResponse.ok(res, 'Edges fetched.', {
    edges,
    nextCursor: { callCursor: nextCallCursor, txnCursor: nextTxnCursor },
  });
}
