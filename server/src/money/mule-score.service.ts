import prisma from '../lib/db.js';
import type { MuleScoreRequest, MuleScore, MuleFiredRule } from './money.schemas.js';
import { hasTimeOfDay, isIstNight } from '../utils/ist.js';
import { passedThrough } from './pass-through.js';

export async function scoreMuleAccount(
  caseId: string,
  opts: MuleScoreRequest
): Promise<MuleScore> {
  const { accountId, config } = opts;

  // 1. Fetch transactions for this account in this case
  const txs = await prisma.transaction.findMany({
    where: {
      caseId,
      OR: [{ fromAccountId: accountId }, { toAccountId: accountId }],
    },
    orderBy: { occurredAt: 'asc' },
  });

  if (txs.length === 0) {
    return { score: 0, riskBand: 'LOW', firedRules: [] };
  }

  let totalIn = 0;
  let totalOut = 0;
  const uniqueSenders = new Set<string>();
  const uniqueReceivers = new Set<string>();
  let nightTxCount = 0;
  let timedTxCount = 0;
  let roundAmountCount = 0;
  let structuringCount = 0;
  
  let maxGapMs = 0;

  for (let i = 0; i < txs.length; i++) {
    const tx = txs[i]!;
    const amount = Number(tx.amount);
    
    if (i > 0) {
      const gap = tx.occurredAt.getTime() - txs[i-1]!.occurredAt.getTime();
      if (gap > maxGapMs) maxGapMs = gap;
    }

    if (hasTimeOfDay(tx.occurredAt)) {
      timedTxCount++;
      if (isIstNight(tx.occurredAt)) nightTxCount++;
    }

    if (amount % 1000 === 0 && amount >= 5000) {
      roundAmountCount++;
    }

    // Structuring: just below limit
    const limit = config.structuringLimit;
    if (amount >= limit * (1 - config.thresholdStructuringPct) && amount < limit) {
      structuringCount++;
    }

    if (tx.toAccountId === accountId) {
      totalIn += amount;
      if (tx.fromAccountId) uniqueSenders.add(tx.fromAccountId);
    } else {
      totalOut += amount;
      if (tx.toAccountId) uniqueReceivers.add(tx.toAccountId);
    }
  }

  const quickPassThroughAmount = passedThrough(
    txs.map((tx) => ({ amount: Number(tx.amount), at: tx.occurredAt, incoming: tx.toAccountId === accountId })),
    24 * 60 * 60 * 1000,
  );

  // Build rules
  const firedRules: MuleFiredRule[] = [];
  let score = 0;

  const addRule = (rule: string, value: number, threshold: number, weight: number) => {
    firedRules.push({ rule, value, threshold, weight });
    score += weight;
  };

  // 1. Fan-in
  if (uniqueSenders.size > 5) {
    addRule('HIGH_FAN_IN', uniqueSenders.size, 5, 15);
  }

  // 2. Fan-out
  if (uniqueReceivers.size > 5) {
    addRule('HIGH_FAN_OUT', uniqueReceivers.size, 5, 15);
  }

  // 3. Pass-through ratio
  if (totalIn > 0) {
    const passThroughRatio = quickPassThroughAmount / totalIn;
    if (passThroughRatio >= config.thresholdPassThrough) {
      addRule('HIGH_PASS_THROUGH', passThroughRatio, config.thresholdPassThrough, 20);
    }
  }

  // 4. Night activity, among the transfers whose time is known
  const nightRatio = timedTxCount ? nightTxCount / timedTxCount : 0;
  if (nightRatio >= config.thresholdNightRatio) {
    addRule('NIGHT_ACTIVITY', nightRatio, config.thresholdNightRatio, 10);
  }

  // 5. Round amounts
  const roundRatio = roundAmountCount / txs.length;
  if (roundRatio >= config.thresholdRoundAmount) {
    addRule('ROUND_AMOUNTS', roundRatio, config.thresholdRoundAmount, 10);
  }

  // 6. Structuring
  if (structuringCount > 0) {
    addRule('STRUCTURING', structuringCount, 1, 20);
  }

  // 7. Dormant to active
  const daysGap = maxGapMs / (1000 * 60 * 60 * 24);
  if (daysGap > 90) {
    addRule('DORMANT_TO_ACTIVE', daysGap, 90, 10);
  }

  // 8. Turnover vs declared income
  const turnover = Math.max(totalIn, totalOut);
  if (config.declaredIncome && config.declaredIncome > 0) {
    const turnoverRatio = turnover / config.declaredIncome;
    if (turnoverRatio > 2.0) {
      addRule('HIGH_TURNOVER_VS_INCOME', turnoverRatio, 2.0, 20);
    }
  }

  // 9. Shared VPA
  const vpas = await prisma.paymentHandle.findMany({
    where: { accountId }
  });
  if (vpas.length > 0) {
    const sharedVpas = await prisma.paymentHandle.count({
      where: {
        vpa: { in: vpas.map(v => v.vpa) },
        accountId: { not: accountId }
      }
    });
    if (sharedVpas > 0) {
      addRule('SHARED_VPA', sharedVpas, 1, 25);
    }
  }

  score = Math.min(Math.round(score), 100);

  let riskBand: 'LOW' | 'MEDIUM' | 'HIGH' = 'LOW';
  if (score >= 60) riskBand = 'HIGH';
  else if (score >= 30) riskBand = 'MEDIUM';

  return { score, riskBand, firedRules };
}
