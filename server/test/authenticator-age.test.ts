/** When an authenticator is due for replacement: the exact moment, and what the settings allow. */
import { afterAll, describe, expect, it } from 'bun:test';
import { describeAuthenticator, earlierForStation } from '../src/auth/authenticator-age.js';
import { parseEnv } from '../src/config/env-schema.js';
import { env } from '../src/env.js';

const saved = env.SECOND_FACTOR_MAX_DAYS;
env.SECOND_FACTOR_MAX_DAYS = 180;
afterAll(() => {
  env.SECOND_FACTOR_MAX_DAYS = saved;
});

const at = (iso: string) => new Date(iso);
const factor = (changes: object = {}) => ({ setUpAt: at('2027-01-01T18:45:00Z'), countedFrom: at('2026-12-23T12:00:00Z'), dueEarlierByDays: 0, replaceDemandedAt: null, ...changes });
// 180 times 24 hours later. It is 1 July, 00:15 in India and still 30 June in UTC.
const DUE = '2027-06-30T18:45:00.000Z';

describe('the date an authenticator is due', () => {
  it('is counted from the moment it was set up, to the second', () => {
    expect(describeAuthenticator(factor()).dueAt).toBe(DUE);
    expect(describeAuthenticator(factor(), at('2027-06-30T18:44:59.999Z')).state).toBe('due_soon');
    expect(describeAuthenticator(factor(), at(DUE)).state).toBe('overdue');
  });

  it('is announced from 14 days before', () => {
    expect(describeAuthenticator(factor(), at('2027-06-16T18:44:59.999Z')).state).toBe('ok');
    expect(describeAuthenticator(factor(), at('2027-06-16T18:45:00.000Z')).state).toBe('due_soon');
  });

  it('does not depend on the time zone the time is written in', () => {
    expect(describeAuthenticator(factor({ setUpAt: at('2027-01-02T00:15:00+05:30') })).dueAt).toBe(DUE);
  });

  it('counts from the day of the update when nobody knows when it was set up, and says so', () => {
    const old = describeAuthenticator(factor({ setUpAt: null }), at('2026-12-23T12:00:01Z'));
    expect(old).toEqual({ setUpAt: null, setUpBefore: '2026-12-23T12:00:00.000Z', dueAt: '2027-06-21T12:00:00.000Z', state: 'ok' });
    expect(describeAuthenticator(factor())).toMatchObject({ setUpAt: '2027-01-01T18:45:00.000Z', setUpBefore: null });
  });

  it('comes earlier for the first authenticator of a station whose turn is earlier', () => {
    expect(describeAuthenticator(factor({ dueEarlierByDays: 14 })).dueAt).toBe('2027-06-16T18:45:00.000Z');
    expect(describeAuthenticator(factor({ setUpAt: null, dueEarlierByDays: 14 })).dueAt).toBe('2027-06-07T12:00:00.000Z');
  });

  it('is never brought forward by more than a third, also when the limit was lowered later', () => {
    expect(describeAuthenticator(factor({ dueEarlierByDays: 119 })).dueAt).toBe('2027-05-01T18:45:00.000Z');
  });

  it('is of no matter once somebody has asked for a new one', () => {
    expect(describeAuthenticator(factor({ replaceDemandedAt: at('2027-01-02T00:00:00Z') }), at('2027-01-03T00:00:00Z')).state).toBe('demanded');
  });
});

describe('the turn of a station', () => {
  const stations = Array.from({ length: 200 }, (_, n) => `station-${n}`);

  it('is the same for everybody of the station, and a whole number of weeks', () => {
    for (const id of stations) {
      expect(earlierForStation(id, 90)).toBe(earlierForStation(id, 90));
      expect(earlierForStation(id, 90) % 7).toBe(0);
    }
  });

  it('spreads the stations over the last month of 90 days, with no week left out or overfull', () => {
    const perTurn = new Map<number, number>();
    for (const id of stations) perTurn.set(earlierForStation(id, 90), (perTurn.get(earlierForStation(id, 90)) ?? 0) + 1);
    expect([...perTurn.keys()].sort((a, b) => a - b)).toEqual([0, 7, 14, 21, 28]);
    expect(Math.max(...perTurn.values())).toBeLessThan(80);
  });

  it('leaves room with the shortest limit, and is none without a station', () => {
    expect(Math.max(...stations.map((id) => earlierForStation(id, 30)))).toBe(7);
    expect(earlierForStation(null, 90)).toBe(0);
  });
});

describe('SECOND_FACTOR_MAX_DAYS', () => {
  const parse = (value?: string) => {
    const result = parseEnv({
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db', BETTER_AUTH_SECRET: 'x'.repeat(32), BETTER_AUTH_URL: 'http://localhost:3000',
      INTERNAL_SERVICE_KEY: 'k'.repeat(32), GATEWAY_SECRET_TOKEN: 't'.repeat(16), S3_ENDPOINT: 'http://localhost:9000', S3_BUCKET: 'b',
      S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 's', ...(value === undefined ? {} : { SECOND_FACTOR_MAX_DAYS: value }),
    });
    return result.success ? result.data.SECOND_FACTOR_MAX_DAYS : String(result.error.issues[0]!.path[0]);
  };

  it('is 90 unless set, and stays between 30 days and a year', () => {
    expect([undefined, '30', '365'].map(parse)).toEqual([90, 30, 365]);
    for (const refused of ['0', '29', '366', '-1', '90.5', 'never']) expect([refused, parse(refused)]).toEqual([refused, 'SECOND_FACTOR_MAX_DAYS']);
  });
});
