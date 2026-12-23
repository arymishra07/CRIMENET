import { cdrQuery } from '../cdr/cdr.db.js';
import prisma from '../lib/db.js';
import type { MoneyTrails, TrailHop, TrailSearchRequest } from './money.schemas.js';
import { fromDbUtc } from '../utils/ist.js';

/**
 * Among thirty accounts that all pay each other there are millions of ways. The search stops at
 * this many, the short ones first, and the answer says that it did.
 */
export const TRAIL_LIMIT = 1000;

export async function findMoneyTrails(
  caseId: string,
  opts: TrailSearchRequest
): Promise<MoneyTrails> {
  const { fromAccountId, maxDepth, minAmount = 0 } = opts;

  const sql = `
    WITH RECURSIVE trail AS (
      SELECT 
        1 AS depth,
        "toAccountId" AS "finalAccountId",
        amount::numeric AS "cumulativeAmount",
        "occurredAt" AS "lastTxAt",
        ARRAY[id] AS path_ids,
        jsonb_build_array(
          jsonb_build_object(
            'depth', 1,
            'transactionId', id,
            'fromAccountId', "fromAccountId",
            'toAccountId', "toAccountId",
            'amount', amount,
            'occurredAt', "occurredAt",
            'sourceEvidenceId', "sourceEvidenceId",
            'sourceRow', "sourceRow"
          )
        ) AS hops
      FROM "transaction"
      WHERE "caseId" = $1
        AND "fromAccountId" = $2
        AND amount >= $3
        AND "toAccountId" IS NOT NULL
        
      UNION ALL
      
      SELECT 
        t.depth + 1,
        tx."toAccountId",
        t."cumulativeAmount" + tx.amount,
        tx."occurredAt",
        t.path_ids || tx.id,
        t.hops || jsonb_build_array(
          jsonb_build_object(
            'depth', t.depth + 1,
            'transactionId', tx.id,
            'fromAccountId', tx."fromAccountId",
            'toAccountId', tx."toAccountId",
            'amount', tx.amount,
            'occurredAt', tx."occurredAt",
            'sourceEvidenceId', tx."sourceEvidenceId",
            'sourceRow', tx."sourceRow"
          )
        )
      FROM trail t
      JOIN "transaction" tx ON tx."fromAccountId" = t."finalAccountId"
      WHERE tx."caseId" = $1
        AND tx."occurredAt" > t."lastTxAt"
        AND tx.amount >= $3
        AND tx."toAccountId" IS NOT NULL
        AND t.depth < $4
        AND NOT (tx.id = ANY(t.path_ids))
    )
    SELECT 
      "finalAccountId",
      "cumulativeAmount",
      hops
    FROM (SELECT * FROM trail LIMIT ${TRAIL_LIMIT + 1}) found
    ORDER BY depth, "cumulativeAmount" DESC
  `;

  const { rows: found } = await cdrQuery<any>(sql, [caseId, fromAccountId, minAmount, maxDepth]);
  const rows = found.slice(0, TRAIL_LIMIT).sort((a, b) => Number(b.cumulativeAmount) - Number(a.cumulativeAmount));
  const fileIds = new Set<string>(rows.flatMap((row) => row.hops.flatMap((h: any) => h.sourceEvidenceId ?? [])));
  const files = fileIds.size
    ? await prisma.evidenceFile.findMany({ where: { id: { in: [...fileIds] }, caseId }, select: { id: true, originalFileName: true } })
    : [];
  const fileNames = new Map(files.map((file) => [file.id, file.originalFileName]));

  const trails = rows.map((row) => {
    const hops: TrailHop[] = row.hops.map((h: any, i: number) => {
      let isPassThrough = false;
      if (i > 0) {
        const prev = row.hops[i - 1];
        const currentAmount = parseFloat(h.amount);
        const prevAmount = parseFloat(prev.amount);
        const currentTime = fromDbUtc(h.occurredAt).getTime();
        const prevTime = fromDbUtc(prev.occurredAt).getTime();
        
        // Amount-conservation heuristic: out >= 0.9 * in within 24h
        if (
          currentAmount >= 0.9 * prevAmount &&
          (currentTime - prevTime) <= 24 * 60 * 60 * 1000
        ) {
          isPassThrough = true;
        }
      }

      return {
        depth: h.depth,
        transactionId: h.transactionId,
        fromAccountId: h.fromAccountId,
        toAccountId: h.toAccountId,
        amount: parseFloat(h.amount),
        occurredAt: fromDbUtc(h.occurredAt),
        sourceEvidenceIds: h.sourceEvidenceId ? [h.sourceEvidenceId] : [],
        source: { evidenceId: h.sourceEvidenceId, fileName: fileNames.get(h.sourceEvidenceId) ?? null, row: h.sourceRow },
        isPassThrough,
      };
    });

    return {
      destinationAccountId: row.finalAccountId,
      // The most that can have travelled the whole way: the smallest of the transfers.
      totalAmount: Math.min(...hops.map((hop) => hop.amount)),
      hops,
    };
  });
  return { trails, truncated: found.length > TRAIL_LIMIT, steps: maxDepth };
}
