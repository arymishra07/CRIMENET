import { describe, it, expect } from 'bun:test';
import { getCaseTimeline, PER_SOURCE_LIMIT } from '../src/timeline/case-timeline.service.js';

const at = (iso: string) => new Date(iso);
const file = { id: 'f1', originalFileName: 'calls.csv', uploadedAt: at('2026-12-01T10:00:00Z') };

function store(rows: Record<string, unknown[]>, seen: unknown[] = []) {
  const table = (name: string) => ({
    findMany: async (args: { where: unknown; take: number }) => {
      seen.push(args.where);
      return (rows[name] ?? []).slice(0, args.take);
    },
    count: async () => (rows[name] ?? []).length,
  });
  return {
    evidenceFile: table('evidence'),
    callRecord: table('calls'),
    transaction: table('transactions'),
    caseJournalEntry: table('journal'),
  } as unknown as Parameters<typeof getCaseTimeline>[1];
}

describe('case timeline', () => {
  it('is empty when the case has no records', async () => {
    expect(await getCaseTimeline('c1', store({}))).toEqual({ events: [], truncated: false, cut: [] });
  });

  it('orders every source by time, asks only for this case and masks account numbers', async () => {
    const seen: unknown[] = [];
    const { events } = await getCaseTimeline('c1', store({
      evidence: [file],
      calls: [{ id: 'k', occurredAt: at('2026-11-03T00:00:00Z'), callType: 'VOICE_MO', durationSeconds: 30,
        callerPhone: { number: '+919800000001' }, calleePhone: { number: '+919800000002' }, sourceEvidence: file }],
      transactions: [{ id: 't', occurredAt: at('2026-11-02T00:00:00Z'), direction: 'DEBIT', currency: 'INR', mode: 'UPI',
        amount: { toFixed: () => '1500.00' }, fromAccount: { accountNumber: '123456789012' }, toAccount: null,
        counterpartyRaw: 'someone@upi', sourceEvidence: null }],
      journal: [{ id: 'j', kind: 'DECISION', summary: 'Freeze requested', createdAt: at('2026-11-01T00:00:00Z') }],
    }, seen));

    expect(events.map((e) => e.type)).toEqual(['decision', 'transaction', 'call', 'evidence_upload']);
    expect(events[1]!.summary).toBe('A/c ending 9012, UPI, someone@upi');
    expect(JSON.stringify(events)).not.toContain('123456789012');
    expect(events[2]!.provenance?.sourceTitle).toBe('calls.csv');
    expect(seen.every((where) => (where as { caseId: string }).caseId === 'c1')).toBe(true);
  });

  it('takes protected people out of file names, numbers, accounts, statements and notes', async () => {
    const hidden = ['Asha Verma', '+919800000002', '123456789012'];
    const mask = (text: string) => hidden.reduce((said, name) => said.replaceAll(name, 'Protected person'), text);
    const named = { ...file, originalFileName: 'Asha Verma calls.csv' };
    const { events } = await getCaseTimeline('c1', store({
      evidence: [named],
      calls: [{ id: 'k', occurredAt: at('2026-11-03T00:00:00Z'), callType: 'VOICE_MO', durationSeconds: 30,
        callerPhone: { number: '+919800000001' }, calleePhone: { number: '+919800000002' }, sourceEvidence: named }],
      transactions: [{ id: 't', occurredAt: at('2026-11-02T00:00:00Z'), direction: 'DEBIT', currency: 'INR', mode: 'UPI',
        amount: { toFixed: () => '1500.00' }, fromAccount: { accountNumber: '123456789012' }, toAccount: null,
        counterpartyRaw: 'Asha Verma', sourceEvidence: null }],
      journal: [{ id: 'j', kind: 'DECISION', summary: 'Asha Verma moved to a safe place', createdAt: at('2026-11-01T00:00:00Z') }],
    }), {}, mask);

    const said = JSON.stringify(events);
    for (const name of [...hidden, '9012']) expect(said).not.toContain(name);
    expect(events[2]!.title).toBe('+919800000001 to Protected person');
    expect(events[1]!.summary).toBe('Protected account, UPI, Protected person');
  });

  it('says when a statement gives the day of a transfer and no time', async () => {
    const transfer = (id: string, occurredAt: string) => ({ id, occurredAt: at(occurredAt), direction: 'DEBIT', currency: 'INR', mode: 'UPI',
      amount: { toFixed: () => '10.00' }, fromAccount: null, toAccount: null, counterpartyRaw: null, sourceEvidence: null });
    // Midnight in India is how a date without a time is stored.
    const { events } = await getCaseTimeline('c1', store({ transactions: [transfer('day', '2026-11-01T18:30:00Z'), transfer('time', '2026-11-02T04:10:00Z')] }));
    expect(events.map((e) => [e.id, e.dateOnly])).toEqual([['transaction-day', true], ['transaction-time', undefined]]);
  });

  it('says which kind was cut, how many there are and where the shown ones begin', async () => {
    const day = 24 * 60 * 60 * 1000;
    const newest = at('2026-12-01T10:00:00Z').getTime();
    const files = (n: number) => Array.from({ length: n }, (_, i) => ({ ...file, id: `f${i}`, uploadedAt: new Date(newest - i * day) }));
    const answer = await getCaseTimeline('c1', store({ evidence: files(PER_SOURCE_LIMIT + 200) }));
    expect(answer.truncated).toBe(true);
    expect(answer.events).toHaveLength(PER_SOURCE_LIMIT);
    expect(answer.cut).toEqual([{
      kind: 'file', shown: PER_SOURCE_LIMIT, total: PER_SOURCE_LIMIT + 200,
      from: new Date(newest - (PER_SOURCE_LIMIT - 1) * day).toISOString(),
    }]);
    // Exactly as many as fit is not a cut.
    expect(await getCaseTimeline('c1', store({ evidence: files(PER_SOURCE_LIMIT) }))).toMatchObject({ truncated: false, cut: [] });
  });

  it('gives the file and the row of a record, and says a call type in words', async () => {
    const call = (id: string, callType: string, durationSeconds: number | null) => ({
      id, occurredAt: at('2026-11-03T00:00:00Z'), callType, durationSeconds, sourceRow: 14,
      callerPhone: { number: '+919800000001' }, calleePhone: { number: '+919800000002' }, sourceEvidence: file,
    });
    const { events } = await getCaseTimeline('c1', store({ calls: [call('a', 'VOICE_MO', 30), call('b', 'SMS_MT', null)] }));
    expect(events.map((e) => [e.type, e.summary])).toEqual([['call', 'Call, 30 seconds'], ['message', 'Text message']]);
    expect(events[0]!.provenance).toEqual({
      sourceType: 'EVIDENCE', sourceId: 'f1', sourceTitle: 'calls.csv', recordedAt: '2026-12-01T10:00:00.000Z', row: 14,
    });
  });

  it('looks only inside the window it is given', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const window = { from: at('2012-07-09T18:30:00Z'), to: at('2012-07-10T18:30:00Z') };
    await getCaseTimeline('c1', store({}, seen), window);
    const inside = { gte: window.from, lt: window.to };
    expect(seen.map((where) => where.occurredAt ?? where.uploadedAt ?? where.createdAt)).toEqual([inside, inside, inside, inside]);
  });
});
