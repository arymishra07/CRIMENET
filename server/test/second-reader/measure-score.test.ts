/** How the measurement counts. It is run on invented papers with a stand-in here; see scripts/second-reader-measure.sh. */
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { markBill, markField, tally } from '../../scripts/second-reader/score.js';
import { playedAnswer, type StandInRequest } from '../../scripts/second-reader/stand-in.js';
import type { BillFieldView } from '../../src/second-reader/bill-fields.js';

const view = (ours: string | null, ...second: Array<string | null>): BillFieldView => ({
  field: 'total', ours, open: ours === null ? 'NOT_FOUND' : null,
  second: second.map((value) => ({ field: 'total', quote: 'x', value, rect: [0, 0, 1, 1], page: 1, agreement: 'ONLY_SECOND_READER' })),
});

describe('a field of a bill', () => {
  test('our own value stays, and a different one is counted as a difference', () => {
    expect(markBill(view('500.00', '900.00'), '500.00')).toEqual({ today: 'right', withReader: 'right', differ: true });
    expect(markBill(view('900.00', '500.00'), '500.00')).toEqual({ today: 'wrong', withReader: 'wrong', differ: true });
  });
  test('an open field is right or wrong by what the second reader pointed to', () => {
    expect(markBill(view(null, '500.00'), '500.00')).toEqual({ today: 'open', withReader: 'right', differ: false });
    expect(markBill(view(null, '900.00'), '500.00')).toEqual({ today: 'open', withReader: 'wrong', differ: false });
  });
  test('two pages that point to different values, a quote without a value and no answer leave it open', () => {
    expect(markBill(view(null, '500.00', '900.00'), '500.00').withReader).toBe('open');
    expect(markBill(view(null, null), '500.00').withReader).toBe('open');
    expect(markBill(view(null), '500.00').withReader).toBe('open');
  });
  test('a value for something that is not printed is counted on its own', () => {
    expect(markBill(view(null, '7.00'), undefined)).toEqual({ today: 'rightly open', withReader: 'extra', differ: false });
  });
  test('the name of a business is compared as the product compares it', () => {
    const issuer = { ...view('Asha Traders'), field: 'issuer' } as BillFieldView;
    expect(markBill(issuer, 'ASHA TRADERS').today).toBe('right');
  });
});

describe('a field of a police report', () => {
  test('the value itself, in either script of digits', () => {
    expect(markField('firNumber', '0042', '0042')).toBe('right');
    expect(markField('firNumber', '0042', '००४२')).toBe('right');
    expect(markField('firNumber', '0042', '0043')).toBe('wrong');
    expect(markField('firNumber', '0042', null)).toBe('open');
  });
  test('parts of a longer text', () => {
    expect(markField('actsAndSections', { has: ['303', '318'] }, 'BNS 303(2), 318(4)')).toBe('right');
    expect(markField('actsAndSections', { has: ['303', '318'] }, 'BNS 303(2)')).toBe('wrong');
  });
  test('the counts add up to what was asked', () => {
    expect(tally(['right', 'right', 'open'])).toEqual({ right: 2, wrong: 0, open: 1, extra: 0, 'rightly open': 0 });
  });
});

test('the stand-in plays right answers, invented quotes and refusals', () => {
  const request = { messages: [{ role: 'user', content: [{ type: 'text', text: '<document>\n1| Total    500\n</document>' }] }] } as unknown as StandInRequest;
  const known = { printed: { total: '500' }, read: (_: string, text: string) => text };
  expect(playedAnswer(request, 0, known).value).toMatchObject({ total: { line: 1, quote: '500', missing: null }, issuer: { missing: 'not_there' } });
  expect(playedAnswer(request, 3, known).value).toMatchObject({ total: { quote: 'INR 9,99,99,999.00' } });
  expect(playedAnswer(request, 6, known).stop).toBe('refusal');
});

describe('the command', () => {
  const run = (...args: string[]) => {
    const { ANTHROPIC_API_KEY: _, ...env } = process.env;
    const { status, stdout } = spawnSync('bash', ['scripts/second-reader-measure.sh', ...args], { cwd: join(import.meta.dir, '../../..'), env, encoding: 'utf8' });
    return { status, stdout };
  };
  test('starts nothing without a clear yes to the cost', () => {
    expect(run()).toMatchObject({ status: 1, stdout: expect.stringContaining('Nothing was started') });
    expect(run('--papers', '1')).toMatchObject({ status: 1, stdout: expect.stringContaining('--paid-run-approved') });
  });
  test('starts nothing with that yes but without a key', () => {
    expect(run('--paid-run-approved')).toMatchObject({ status: 1, stdout: expect.stringContaining('ANTHROPIC_API_KEY is not set') });
  });
});
