/** The book of calls: what was asked, what it cost, and whether another one may be made. */
import type { SecondReaderFeature } from '../config/claude-models.js';
import type { Prisma } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import type { ReadError, Usage } from './reader.js';
import { monthlyLimit } from './settings.js';

/** These hold also when the owner has set no spending limit. */
export const BOUNDS = { sameInput: 3, page: 20, file: 40 } as const;
const DAY = 24 * 60 * 60 * 1000;
/** No call takes this long: the server stopped while it ran. */
const BROKEN_OFF_AFTER = 5 * 60 * 1000;
/** One writer at a time, across every API instance, so that two calls cannot both take the last of the limit. */
const LOCK = 0x5ec04ead;

type Db = Pick<typeof prisma, 'secondReading'>;

export interface NewCall {
  caseId: string; evidenceFileId: string; page: number; part: SecondReaderFeature; target: string; sourceKey: string; inputKey: string; promptVersion: string;
  approvalId: string; provider: string; region: string; askedModel: string; picture: boolean; hidden: number; startedById: string;
  /** The most it can cost, counted as spent until the real cost is known. */
  costNanoUsd: bigint;
}

/** The first moment of the calendar month in India. */
export function monthStart(now = new Date()): Date {
  const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(now).split('-');
  return new Date(`${year}-${month}-01T00:00:00+05:30`);
}

/** Billionths of a dollar as "0.0123". */
export const dollars = (nano: bigint): string => `${nano / 1_000_000_000n}.${String(nano % 1_000_000_000n).padStart(9, '0').slice(0, 4)}`;

export async function spentThisMonth(db: Db = prisma): Promise<{ nanoUsd: bigint; calls: number }> {
  const { _sum, _count } = await db.secondReading.aggregate({ where: { startedAt: { gte: monthStart() } }, _sum: { costNanoUsd: true }, _count: true });
  return { nanoUsd: _sum.costNanoUsd ?? 0n, calls: _count };
}

/** The stored answer to exactly this input. It is never paid for again. */
export const answered = (inputKey: string) => prisma.secondReading.findFirst({ where: { inputKey, state: 'DONE' } });

/**
 * Takes a place in the book before anything is sent, or says why not. Calls that cost nothing, such as those
 * made while the provider was down, are forgotten after a day.
 */
export async function reserve(call: NewCall) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK}::bigint)`;
    const now = Date.now();
    await tx.secondReading.updateMany({
      where: { inputKey: call.inputKey, state: 'RUNNING', startedAt: { lt: new Date(now - BROKEN_OFF_AFTER) } },
      data: { state: 'ERROR', error: 'BROKEN_OFF', finishedAt: new Date(now) },
    });
    // Both states in one look: an answer may arrive between two.
    const done = await tx.secondReading.findFirst({ where: { inputKey: call.inputKey, state: { in: ['RUNNING', 'DONE'] } } });
    if (done?.state === 'RUNNING') throw AppError.conflict(409, 'This place is being read right now. Wait for the answer.');
    if (done) return { done };

    const counted: Prisma.SecondReadingWhereInput = {
      evidenceFileId: call.evidenceFileId, OR: [{ costNanoUsd: { gt: 0n } }, { startedAt: { gt: new Date(now - DAY) } }],
    };
    const same = await tx.secondReading.count({ where: { ...counted, inputKey: call.inputKey } });
    const page = await tx.secondReading.count({ where: { ...counted, page: call.page } });
    const file = await tx.secondReading.count({ where: counted });
    if (same >= BOUNDS.sameInput) throw AppError.tooManyRequests(429, `The second reader was asked about this place ${same} times and gave no answer. It is not asked again.`);
    if (page >= BOUNDS.page) throw AppError.tooManyRequests(429, `The second reader was asked ${page} times about this page. That is the most for one page.`);
    if (file >= BOUNDS.file) throw AppError.tooManyRequests(429, `The second reader was asked ${file} times about this file. That is the most for one file.`);

    const limit = monthlyLimit();
    const { nanoUsd } = await spentThisMonth(tx);
    if (limit !== null && nanoUsd + call.costNanoUsd > limit) {
      throw AppError.tooManyRequests(429, `This would pass the spending limit of the second reader for this month: ${dollars(nanoUsd)} of ${dollars(limit)} US dollars are spent or set aside.`);
    }
    return { id: (await tx.secondReading.create({ data: call, select: { id: true } })).id };
  });
}

export interface Ended { answeredBy?: string; usage: Usage | null; costNanoUsd?: bigint }

const spent = ({ answeredBy, usage, costNanoUsd }: Ended) => ({
  answeredBy, finishedAt: new Date(),
  ...(usage && { inputTokens: usage.input, outputTokens: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite }),
  // Without a word from the provider the amount set aside stays counted.
  ...(costNanoUsd !== undefined && { costNanoUsd, costEstimated: false }),
});

export const finish = (id: string, ended: Ended, result: object, dropped: number) =>
  prisma.secondReading.update({ where: { id, state: 'RUNNING' }, data: { ...spent(ended), state: 'DONE', result: result as Prisma.InputJsonValue, dropped } });

export const fail = (id: string, ended: Ended, error: ReadError) =>
  prisma.secondReading.update({ where: { id, state: 'RUNNING' }, data: { ...spent(ended), state: 'ERROR', error } });
