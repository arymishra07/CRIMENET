/**
 * Looks for words in the files of cases the officer cannot open. It returns file ids only;
 * what may be said about them is decided by the blind-hit builder.
 */
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { buildCaseScope, type CaseUser } from '../auth/case-access.service.js';

const MOST_HITS = 20;

export async function findInOtherCases(user: CaseUser, query: string): Promise<string[]> {
  const own = await buildCaseScope(user);
  const restricted = env.BLIND_HIT_INCLUDE_RESTRICTED ? {} : { classification: { not: 'RESTRICTED' as const } };

  const rows = await prisma.caseNarrativeEmbedding.findMany({
    where: {
      textSnippet: { contains: query, mode: 'insensitive' },
      evidenceFileId: { not: null },
      case: { NOT: own, ...restricted },
      // A file already opened to the officer needs no request.
      evidenceFile: {
        is: { accessGrants: { none: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } } } },
      },
    },
    distinct: ['evidenceFileId'],
    select: { evidenceFileId: true },
    orderBy: { evidenceFileId: 'asc' },
    take: MOST_HITS,
  });
  return rows.map((row) => row.evidenceFileId!);
}
