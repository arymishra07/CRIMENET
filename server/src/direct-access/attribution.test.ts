import { describe, expect, it } from 'bun:test';
import { attribute, bothAnswers, type Act, type Holder } from './attribution.js';
import { joinGaps, type Gap, type GapReason } from './gaps.js';

const at = (time: string) => new Date(`2026-12-20T${time}Z`);
let seq = 0;
const act = (time: string, account: string | null, holder: Holder = 'PERSONAL', more: Partial<Act> = {}): Act => ({
  seq: String(++seq), at: at(time), from: at(time), account, holder, address: '10.0.0.7', program: 'aws-cli', operation: 's3_PutObject', exact: true, ...more,
});
const gap = (from: string, to: string, how: GapReason = 'SILENT'): Gap => ({ source: 'FILES', from: at(from), to: at(to), how });
const window = { from: at('10:00:00'), to: at('11:00:00') };

describe('who is named for a change', () => {
  it('names the one account whose write fits the time the store gives', () => {
    const answer = attribute({ window, changedAt: at('10:20:05'), acts: [act('10:20:06', 'asha'), act('10:40:00', 'ravi', 'PERSONAL', { exact: false })], gaps: [] });
    expect(answer.attribution).toBe('ACCOUNT_RECORDED');
    expect(answer.named.map((item) => item.account)).toEqual(['asha']);
    expect(answer.others.map((item) => item.account)).toEqual(['ravi']);
  });

  it('counts a long upload from its beginning', () => {
    const upload = act('10:30:00', 'asha', 'PERSONAL', { from: at('10:25:00') });
    expect(attribute({ window, changedAt: at('10:27:00'), acts: [upload], gaps: [] }).attribution).toBe('ACCOUNT_RECORDED');
  });

  it('says so when one key is used by several people or services', () => {
    expect(attribute({ window, changedAt: at('10:20:05'), acts: [act('10:20:06', 'root', 'SHARED')], gaps: [] }).attribution).toBe('SHARED_ACCOUNT');
  });

  it('keeps an account that is in no list, and does not call it shared', () => {
    const answer = attribute({ window, changedAt: null, acts: [act('10:20:06', 'stranger', 'UNLISTED')], gaps: [] });
    expect(answer.attribution).toBe('ACCOUNT_RECORDED');
    expect(answer.named[0]!.holder).toBe('UNLISTED');
  });

  it('names several accounts and picks none', () => {
    const acts = [act('10:20:06', 'asha'), act('10:20:06', 'ravi')];
    expect(attribute({ window, changedAt: at('10:20:06'), acts, gaps: [] }).attribution).toBe('SEVERAL_ACCOUNTS');
    expect(attribute({ window, changedAt: null, acts, gaps: [] }).named).toHaveLength(2);
  });

  it('does not blame the last writer for a file that was changed later on the disk', () => {
    const answer = attribute({ window, changedAt: at('10:45:00'), acts: [act('10:20:06', 'asha')], gaps: [] });
    expect(answer.attribution).toBe('NOT_RECORDED');
    expect(answer.named).toEqual([]);
    expect(answer.others).toHaveLength(1);
  });

  it('says that records are missing when the change falls into a time without any', () => {
    const answer = attribute({ window, changedAt: at('10:45:00'), acts: [act('10:20:06', 'asha')], gaps: [gap('10:40:00', '10:50:00')] });
    expect(answer.attribution).toBe('RECORDS_MISSING');
  });

  it('still names the recorded account when the gap is at another time, and shows the gap', () => {
    const answer = attribute({ window, changedAt: at('10:20:06'), acts: [act('10:20:06', 'asha')], gaps: [gap('10:40:00', '10:50:00')] });
    expect(answer.attribution).toBe('ACCOUNT_RECORDED');
    expect(answer.gaps).toHaveLength(1);
  });

  it('does not count records that were only read late as missing', () => {
    const late = gap('10:10:00', '10:50:00', 'LATE');
    expect(attribute({ window, changedAt: at('10:20:06'), acts: [], gaps: [late] }).attribution).toBe('NOT_RECORDED');
    expect(attribute({ window, changedAt: at('10:20:06'), acts: [act('10:20:06', 'asha')], gaps: [late] })).toMatchObject({ attribution: 'ACCOUNT_RECORDED', gaps: [late] });
  });

  it('does not trust a change time from before the last good check', () => {
    // Somebody wrote on the disk and set the time back to that of the upload, which the application made.
    const upload = act('08:00:00', 'crimenet_app', 'SHARED');
    const answer = attribute({ window, changedAt: at('08:00:00'), acts: [upload], gaps: [] });
    expect(answer).toMatchObject({ attribution: 'NOT_RECORDED', changedAtFits: false, named: [] });
  });

  it('prefers the record of the row itself over a statement that only names the table', () => {
    const answer = attribute({ window, changedAt: null, gaps: [], acts: [act('10:05:00', 'ravi', 'PERSONAL', { exact: false }), act('10:20:00', 'asha')] });
    expect(answer.named.map((item) => item.account)).toEqual(['asha']);
    expect(attribute({ window, changedAt: null, gaps: [], acts: [act('10:05:00', 'ravi', 'PERSONAL', { exact: false })] }).attribution).toBe('ACCOUNT_RECORDED');
  });

  it('does not name a request that carried no account', () => {
    expect(attribute({ window, changedAt: null, acts: [act('10:20:00', null)], gaps: [] }).attribution).toBe('NOT_RECORDED');
  });

  it('works without any earlier check', () => {
    const answer = attribute({ window: { from: null, to: at('11:00:00') }, changedAt: null, acts: [act('01:00:00', 'asha')], gaps: [] });
    expect(answer.attribution).toBe('ACCOUNT_RECORDED');
  });
});

describe('bytes and row changed together', () => {
  const of = (account: string | null) => attribute({ window, changedAt: null, acts: account ? [act('10:20:00', account)] : [], gaps: [] });
  it('names an account only when both changes have one', () => {
    expect(bothAnswers(of('asha'), of('asha')).attribution).toBe('ACCOUNT_RECORDED');
    expect(bothAnswers(of('asha'), of('ravi')).attribution).toBe('SEVERAL_ACCOUNTS');
    expect(bothAnswers(of('asha'), of(null))).toMatchObject({ attribution: 'NOT_RECORDED', named: [{ account: 'asha' }] });
  });
});

describe('gaps', () => {
  it('joins those that touch, per source and reason', () => {
    const joined = joinGaps([gap('10:03:00', '10:05:00'), gap('10:00:00', '10:03:00'), gap('10:00:00', '10:04:00', 'LOST')]);
    expect(joined).toHaveLength(2);
    expect(joined.find((item) => item.how === 'SILENT')).toMatchObject({ from: at('10:00:00'), to: at('10:05:00') });
  });
});
