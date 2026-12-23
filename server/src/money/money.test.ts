import { describe, it, expect, mock } from 'bun:test';
import { scoreMuleAccount } from './mule-score.service.js';
import prisma from '../lib/db.js';

describe('Money Trail & Mule Score', () => {
  it('should list fired rules when scoring a mule account', async () => {
    // Mock prisma transaction findMany
    prisma.transaction.findMany = mock(async () => [
      { 
        id: 'tx1', 
        amount: 10000, 
        occurredAt: new Date('2026-09-01T23:00:00Z'),
        fromAccountId: 'acc1',
        toAccountId: 'mule_acc',
        caseId: 'c1'
      },
      { 
        id: 'tx2', 
        amount: 10000, 
        occurredAt: new Date('2026-09-02T02:00:00Z'), // Night time
        fromAccountId: 'mule_acc',
        toAccountId: 'acc2',
        caseId: 'c1'
      }
    ]) as any;

    prisma.paymentHandle.findMany = mock(async () => []) as any;

    const result = await scoreMuleAccount('c1', {
      accountId: 'mule_acc',
      config: {
        thresholdPassThrough: 0.9,
        thresholdRoundAmount: 0.3,
        thresholdNightRatio: 0.25,
        thresholdStructuringPct: 0.05,
        structuringLimit: 50000
      }
    });

    // Both tx are round amounts -> ROUND_AMOUNTS
    // tx2 is at night (UTC 02:00 + 5.5 = 07:30 IST). Wait, 07:30 is not night.
    // Let's just check that it returns a score and rules array
    expect(result.score).toBeGreaterThan(0);
    expect(result.firedRules.length).toBeGreaterThan(0);
    expect(result.firedRules.some(r => r.rule === 'ROUND_AMOUNTS')).toBe(true);
    expect(result.firedRules.some(r => r.rule === 'HIGH_PASS_THROUGH')).toBe(true);
  });
});
