/** The hour an officer sees is the hour in India, and a date without a time is not "night". */
import { describe, expect, it, mock } from 'bun:test';
import { hasTimeOfDay, isIstNight, istSql } from '../src/utils/ist.js';

const statements: string[] = [];
let transactions: unknown[] = [];

mock.module('../src/lib/db.js', () => ({
  default: {
    transaction: { findMany: async () => transactions },
    paymentHandle: { findMany: async () => [] },
    $transaction: async (run: (tx: unknown) => unknown) =>
      run({ $executeRawUnsafe: async () => 0, $queryRawUnsafe: async (sql: string) => (statements.push(sql), []) }),
  },
}));

const { activityHeatmap } = await import('../src/cdr/activity-heatmap.service.js');
const { topContacts } = await import('../src/cdr/top-contacts.service.js');
const { scoreMuleAccount } = await import('../src/money/mule-score.service.js');

const ist = (time: string) => new Date(`2026-12-01T${time}:00+05:30`);
const config = {
  thresholdPassThrough: 0.9, thresholdRoundAmount: 0.3, thresholdNightRatio: 0.25,
  thresholdStructuringPct: 0.05, structuringLimit: 50000,
};
const transfer = (occurredAt: Date, id: string) => ({ id, amount: 1234, occurredAt, fromAccountId: 'other', toAccountId: 'acc', caseId: 'c1' });
const flagsNight = async () =>
  (await scoreMuleAccount('c1', { accountId: 'acc', config })).firedRules.some((r) => r.rule === 'NIGHT_ACTIVITY');

describe('Indian time', () => {
  it('draws night from 22:00 to 06:00 in India', () => {
    expect(['21:59', '22:00', '05:59', '06:00', '06:15'].map((t) => isIstNight(ist(t)))).toEqual([false, true, true, false, false]);
  });

  it('knows a date without a time', () => {
    expect(hasTimeOfDay(ist('00:00'))).toBe(false);
    expect(hasTimeOfDay(ist('00:01'))).toBe(true);
  });

  it('converts the stored UTC time before taking the hour, in both call analyses', async () => {
    statements.length = 0;
    await activityHeatmap('c1', '+910000000001');
    await topContacts('c1', '+910000000001');
    const converted = istSql('cr."occurredAt"');
    expect(statements[0]).toContain(`EXTRACT(HOUR FROM ${converted})`);
    expect(statements[1]).toContain(`EXTRACT(HOUR FROM ${converted}) >= 22`);
  });

  it('does not call transfers dated without a time night activity', async () => {
    transactions = [transfer(ist('00:00'), 't1'), transfer(ist('00:00'), 't2')];
    expect(await flagsNight()).toBe(false);
    transactions = [transfer(ist('23:30'), 't1'), transfer(ist('00:00'), 't2')];
    expect(await flagsNight()).toBe(true);
  });
});
