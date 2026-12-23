/** When something may leave, what it costs, and what is written down. The provider is a local stand-in, not the real model. */
import { beforeEach, describe, expect, it } from 'bun:test';
import { z } from 'zod';
import type { ReadAnswer, Reader } from '../../src/second-reader/reader.js';
import { A_FILE, OFFICER, secondReaderWorld, standInNetwork } from '../helpers/second-reader.js';

const world = secondReaderWorld();
const net = standInNetwork();
const { ask } = await import('../../src/second-reader/ask.js');
const { BOUNDS, dollars, monthStart, spentThisMonth } = await import('../../src/second-reader/calls.js');
const { monthlyLimit, refusalFor } = await import('../../src/second-reader/settings.js');

const CENT = 10_000_000n;
let asked: string[] = [];
let answer: () => Promise<ReadAnswer> | ReadAnswer;
/** A reader whose calls can cost up to 10 cents and do cost 1. */
const reader: Reader = {
  provider: 'Anthropic', model: 'stand-in',
  read: async (request) => {
    asked.push('text' in request.document ? request.document.text : 'picture');
    return answer();
  },
  mostItCanCost: () => 10n * CENT,
  costOf: () => CENT,
};
const usage = { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 };
const good = (): ReadAnswer => ({ ok: true, value: { text: 'read' }, model: 'stand-in', usage });

const question = (page = 1, more: Record<string, unknown> = {}) => ({
  part: 'bill-fields' as const, caseId: 'case-1', evidenceFileId: A_FILE.id, page, target: 'page', source: ['a line'], officerId: OFFICER.id,
  prepare: async () => ({ document: { text: `text of page ${page}` }, question: 'q', schema: z.any(), effort: 'low' as const, maxTokens: 100, check: (value: unknown) => ({ result: value as object, dropped: 0 }) }),
  ...more,
});
const failed = (work: Promise<unknown>) => work.then(() => { throw new Error('It was answered'); }, (error) => error as { statusCode: number; message: string });
const rows = () => world.store.secondReading!;

beforeEach(() => {
  world.reset();
  asked = [];
  net.sent.length = net.elsewhere.length = 0;
  answer = good;
});

describe('nothing leaves', () => {
  const OFF: Array<[string, () => void, string]> = [
    ['with the module off', () => (world.env.CLAUDE_FEATURES = ''), 'switched off'],
    ['with only another part on', () => (world.env.CLAUDE_FEATURES = 'fir-fields'), 'switched off'],
    ['without a key', () => (world.env.ANTHROPIC_API_KEY = undefined), 'has no key'],
    ['at limit 0', () => (world.env.CLAUDE_MONTHLY_LIMIT_USD = '0'), 'limit of the second reader is 0'],
    ['at NONE', () => (world.env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = 'NONE'), 'No case data may leave'],
    ['for a sensitive case', () => (world.store.case![0]!.classification = 'SENSITIVE'), 'not marked routine'],
    ['for a restricted case', () => (world.store.case![0]!.classification = 'RESTRICTED'), 'not marked routine'],
    ['for a case nobody knows', () => (world.store.case!.length = 0), 'not marked routine'],
    ['for a case with a protected person', () => world.store.personCase!.push({ caseId: 'case-1', personId: 'p', sensitivity: 'NONE', person: { fullName: 'Asha', aliases: [], isMinor: true, caseLinks: [] } }), 'the law protects'],
    ['without an approval', () => (world.store.secondReaderApproval!.length = 0), 'written approval'],
    ['after the approval was withdrawn', () => (world.store.secondReaderApproval![0]!.withdrawnAt = new Date()), 'written approval'],
  ];
  for (const [when, change, reason] of OFF) {
    it(when, async () => {
      change();
      const error = await failed(ask(question(), reader));
      expect(error.statusCode).toBe(403);
      expect(error.message).toContain(reason);
      expect([asked, rows(), world.audited, net.sent]).toEqual([[], [], [], []]);
    });
  }

  it('for a sensitive or restricted case, also when other providers may be sent everything', async () => {
    world.env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = 'RESTRICTED';
    for (const classification of ['SENSITIVE', 'RESTRICTED']) {
      world.store.case![0]!.classification = classification;
      expect((await failed(ask(question(), reader))).statusCode).toBe(403);
    }
    expect(asked).toEqual([]);
  });

  it('as a picture without the setting for pictures', async () => {
    world.env.CLAUDE_SEND_PICTURES = false;
    expect(await refusalFor('fir-fields', 'case-1')).toBe('PICTURES_OFF');
    expect(await refusalFor('bill-fields', 'case-1')).toBeNull();
  });

  it('when the case became sensitive while the page was being prepared', async () => {
    const slow = question();
    const error = await failed(ask({ ...slow, prepare: async () => { world.store.case![0]!.classification = 'SENSITIVE'; return slow.prepare(); } }, reader));
    expect(error.statusCode).toBe(403);
    expect([asked, rows()]).toEqual([[], []]);
  });

  it('that is not in the audit log, and it costs nothing', async () => {
    world.auditFails = true;
    await failed(ask(question(), reader));
    expect(asked).toEqual([]);
    expect(rows()[0]).toMatchObject({ state: 'ERROR', error: 'NOT_SENT', costNanoUsd: 0n });
  });
});

describe('the spending limit', () => {
  it('stops the next call, and says how much is spent', async () => {
    world.env.CLAUDE_MONTHLY_LIMIT_USD = '0.11';
    await ask(question(1), reader);
    await ask(question(2), reader);
    const error = await failed(ask(question(3), reader));
    expect(error.statusCode).toBe(429);
    expect(error.message).toContain('0.0200 of 0.1100');
    expect(asked).toHaveLength(2);
  });

  it('holds when calls run side by side: what a call can cost is set aside before it is sent', async () => {
    world.env.CLAUDE_MONTHLY_LIMIT_USD = '0.25';
    let letGo = () => {};
    const held = new Promise<void>((resolve) => (letGo = resolve));
    answer = () => {
      if (asked.length > 2) letGo();
      return held.then(good);
    };
    let refused = 0;
    const calls = [1, 2, 3, 4, 5].map((page) => ask(question(page), reader).catch(({ statusCode }) => {
      expect(statusCode).toBe(429);
      if (++refused === 3) letGo(); // the other two are still waiting for their answers
    }));
    await Promise.all(calls);
    expect(asked).toHaveLength(2);
  });

  it('counts the most a call can cost when the provider did not say what it did', async () => {
    answer = () => ({ ok: false, error: 'TIMEOUT', usage: null });
    await failed(ask(question(), reader));
    expect(rows()[0]).toMatchObject({ state: 'ERROR', error: 'TIMEOUT', costNanoUsd: 10n * CENT, costEstimated: true });
    expect(await spentThisMonth()).toEqual({ nanoUsd: 10n * CENT, calls: 1 });
  });

  it('counts an answer that could not be used at its real cost', async () => {
    answer = () => ({ ok: false, error: 'CUT_OFF', model: 'stand-in', usage });
    await failed(ask(question(), reader));
    expect(rows()[0]).toMatchObject({ costNanoUsd: CENT, costEstimated: false, outputTokens: 10 });
  });

  it('is read as dollars and cents, and starts again with the month in India', () => {
    const limits = ['5', '5.5', '0.05', 'none', '0.00'].map((value) => { world.env.CLAUDE_MONTHLY_LIMIT_USD = value; return monthlyLimit(); });
    expect(limits).toEqual([500n * CENT, 550n * CENT, 5n * CENT, null, 0n]);
    expect(monthStart(new Date('2026-12-31T19:00:00Z')).toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(monthStart(new Date('2026-12-31T18:00:00Z')).toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(dollars(1_234_567_890n)).toBe('1.2345');
  });
});

describe('without a spending limit', () => {
  beforeEach(() => void (world.env.CLAUDE_MONTHLY_LIMIT_USD = 'none'));

  it('spending is still counted', async () => {
    await ask(question(1), reader);
    expect(await spentThisMonth()).toEqual({ nanoUsd: CENT, calls: 1 });
  });

  it('a place that gives no answer is asked about three times and no more', async () => {
    answer = () => ({ ok: false, error: 'WRONG_FORM', model: 'stand-in', usage });
    for (let i = 0; i < BOUNDS.sameInput; i++) expect((await failed(ask(question(), reader))).statusCode).toBe(503);
    expect((await failed(ask(question(), reader))).statusCode).toBe(429);
    expect(asked).toHaveLength(BOUNDS.sameInput);
  });

  it('a page and a file are asked about a limited number of times', async () => {
    for (let i = 0; i < BOUNDS.page; i++) await ask(question(1, { target: `field ${i}` }), reader);
    expect((await failed(ask(question(1, { target: 'one more' }), reader))).message).toContain('about this page');
    for (let i = 0; i < BOUNDS.file - BOUNDS.page; i++) await ask(question(i + 2), reader);
    expect((await failed(ask(question(900), reader))).message).toContain('about this file');
    expect(asked).toHaveLength(BOUNDS.file);
  });

  it('attempts that cost nothing are forgotten after a day', async () => {
    answer = () => ({ ok: false, error: 'BUSY', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
    const free = { ...reader, costOf: () => 0n };
    for (let i = 0; i < BOUNDS.sameInput; i++) await failed(ask(question(), free));
    expect((await failed(ask(question(), free))).statusCode).toBe(429);
    for (const row of rows()) row.startedAt = new Date(Date.now() - 25 * 3_600_000);
    answer = good;
    expect((await ask(question(), free)).state).toBe('DONE');
  });
});

describe('the same input', () => {
  it('is not paid for twice, and its answer is not prepared again', async () => {
    const first = await ask(question(), reader);
    let prepared = false;
    const second = await ask(question(1, { prepare: async () => { prepared = true; throw new Error('not needed'); } }), reader);
    expect([second.id, prepared, asked.length]).toEqual([first.id, false, 1]);
  });

  it('is sent once when two officers ask at the same moment', async () => {
    const results = await Promise.allSettled([ask(question(), reader), ask(question(), reader)]);
    expect(asked).toHaveLength(1);
    const lost = results.find((one): one is PromiseRejectedResult => one.status === 'rejected');
    if (lost) expect(lost.reason).toMatchObject({ statusCode: 409 });
  });

  it('is asked again for another model or another reading of the page', async () => {
    await ask(question(), reader);
    await ask(question(), { ...reader, model: 'another' });
    await ask(question(1, { source: ['another line'] }), reader);
    expect(asked).toHaveLength(3);
  });

  it('in another file is another question: no answer crosses from one case to the next', async () => {
    world.store.case!.push({ ...world.store.case![0]!, id: 'case-2' });
    await ask(question(), reader);
    await ask(question(1, { caseId: 'case-2', evidenceFileId: 'file-2' }), reader);
    expect(asked).toHaveLength(2);
    expect(rows().map(({ caseId, evidenceFileId }) => [caseId, evidenceFileId])).toEqual([['case-1', 'file-1'], ['case-2', 'file-2']]);
  });

  it('can be asked again when the server stopped while waiting', async () => {
    answer = () => new Promise(() => {});
    void ask(question(), reader).catch(() => {});
    while (asked.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    answer = good;
    expect((await failed(ask(question(), reader))).statusCode).toBe(409);
    rows()[0]!.startedAt = new Date(Date.now() - 10 * 60_000);
    expect((await ask(question(), reader)).state).toBe('DONE');
    expect(rows()[0]).toMatchObject({ state: 'ERROR', error: 'BROKEN_OFF', costNanoUsd: 10n * CENT });
  });
});

describe('a failure', () => {
  it('is an error in plain words and never an empty result', async () => {
    for (const error of ['REFUSED', 'CUT_OFF', 'WRONG_FORM', 'TIMEOUT', 'BROKEN_OFF', 'BUSY', 'NOT_ACCEPTED', 'NOT_SENT'] as const) {
      answer = () => ({ ok: false, error, usage: null });
      const thrown = await failed(ask(question(1, { target: error }), reader));
      expect(thrown.statusCode).toBe(503);
      expect(thrown.message).toContain('it does not mean that nothing is there');
      expect(rows().at(-1)).toMatchObject({ state: 'ERROR', error, result: null });
    }
  });

  it('also when the reader throws or our own check cannot use the answer', async () => {
    answer = () => { throw new Error('page text in an error'); };
    await failed(ask(question(1), reader));
    answer = good;
    const checked = question(2);
    await failed(ask({ ...checked, prepare: async () => ({ ...(await checked.prepare()), check: () => { throw new Error('neither'); } }) }, reader));
    expect(rows().map(({ state, error }) => [state, error])).toEqual([['ERROR', 'BROKEN_OFF'], ['ERROR', 'WRONG_FORM']]);
    expect(JSON.stringify(world.logged)).not.toContain('page text');
  });
});

it('the audit log names the officer, the case and the place, and neither log holds the text', async () => {
  answer = () => ({ ok: true, value: { text: 'secret answer' }, model: 'stand-in', usage });
  await ask(question(), reader);
  expect(world.audited).toEqual([{
    action: 'WRITE', actorType: 'USER', outcome: 'SUCCESS', userId: OFFICER.id, caseId: 'case-1', resourceType: 'second_reading', resourceId: rows()[0]!.id,
    metadata: { sentTo: 'Anthropic', model: 'stand-in', region: 'us', part: 'bill-fields', evidenceFileId: 'file-1', page: 1, target: 'page', picture: false, hidden: 0, approvalId: 'approval-1' },
  }]);
  expect(JSON.stringify([world.audited, world.logged])).not.toMatch(/text of page|secret answer|stand-in-key/);
});
