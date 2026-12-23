import { describe, expect, it } from 'bun:test';
import { DateColumn, readWhen, type DateReading } from './read-when.js';

const NOW = Date.UTC(2026, 11, 23);
const DAY_FIRST: DateReading = { order: 'DMY' };
const at = (date: string, time?: string, reading = DAY_FIRST, zone?: string) => {
  const read = readWhen(date, time, reading, zone, NOW);
  return 'utc' in read ? new Date(read.utc.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ') : read.problem;
};

describe('a day as banks and operators write it', () => {
  it.each([
    '1/4/2024', '01/04/2024', '01-04-2024', '01.04.2024', '01/04/24', '1/4/24', '01-Apr-2024', '01-APR-24', '1 Apr 2024', '1st April 2024',
    '01 April, 2024', 'Apr 1, 2024', 'Mon, 01 Apr 2024', '2024-04-01', '2024/04/01', '20240401', '01 / 04 / 2024', "01-Apr'24", '01Apr2024',
  ])('%s', (written) => expect(at(written)).toBe('2024-04-01 00:00:00'));

  it.each([
    ['01/04/2024 10:20:30', undefined], ['01/04/2024 10:20:30 AM', undefined], ['2024-04-01T10:20:30', undefined], ['2024-04-01T10:20:30.000+05:30', undefined],
    ['2024-04-01T04:50:30Z', undefined], ['2024-04-01 10:20:30 IST', undefined], ['20240401102030', undefined], ['01-04-2024 - 10:20:30', undefined],
    ['01/04/2024', '10:20:30'], ['01/04/2024', '10:20:30 am'], ['01/04/2024', '102030'], ['01/04/2024', '10.20.30'], ['01/04/2024', '0.43090277777777775'],
    ['2024-04-01', '2024-04-01 10:20:30'], ['01-Apr-2024', '10:20:30 hrs'], ['2024-04-01 00:00:00', '10:20:30'],
  ])('%s and %s', (date, time) => expect(at(date, time)).toBe('2024-04-01 10:20:30'));

  it('knows the second half of the day', () => {
    expect(at('01/04/2024 10:20 PM')).toBe('2024-04-01 22:20:00');
    expect(at('01/04/2024', '12:05:00 AM')).toBe('2024-04-01 00:05:00');
    expect(at('01/04/2024', '12:05:00 PM')).toBe('2024-04-01 12:05:00');
    expect(at('01/04/2024', '13:05 PM')).toMatch(/time was not understood/);
    expect(at('1-4-2024 0:5:9')).toBe('2024-04-01 00:05:09');
  });

  it('takes a five-digit number for a day of Excel only in a column of them', () => {
    expect(at('45383.5', undefined, { order: 'DMY', serials: true })).toBe('2024-04-01 12:00:00');
    expect(at('45383')).toMatch(/not understood/);
  });

  it('uses the zone a list names', () => {
    expect(at('01/04/2024 10:20:30', undefined, DAY_FIRST, 'UTC')).toBe('2024-04-01 15:50:30');
    expect(at('01/04/2024 10:20:30', undefined, DAY_FIRST, 'UTC-4:00')).toBe('2024-04-01 19:50:30');
    expect(at('01/07/2024 10:20:30', undefined, DAY_FIRST, 'America/New_York')).toBe('2024-07-01 19:50:30');
  });
});

describe('a day that cannot be right', () => {
  it.each([
    ['31/02/2024', /not understood/], ['00/04/2024', /not understood/], ['TOTAL', /not understood/], ['', /no date/], ['01/04/1969', /before 1970/],
    ['01/04/2031', /in the future/], ['01/04/99', /in the future/], ['04/25/2024', /month would be over 12/], ['123456', /not understood/], ['1-2-3', /not understood/],
    ['501000012345678', /not understood/], ['12 Market Road 2024', /not understood/], ['01/04/2024 25:00', /not understood/],
  ])('%s', (written, why) => expect(at(written)).toMatch(why));

  it('is refused when two columns disagree', () => {
    expect(at('01/04/2024', '02/04/2024 10:20:30')).toMatch(/different days/);
    expect(at('01/04/2024 09:00:00', '10:20:30')).toMatch(/different times/);
  });
});

describe('the order of a whole column', () => {
  const column = (...values: string[]) => {
    const dates = new DateColumn();
    values.forEach((value) => dates.add(value));
    return dates;
  };

  it('is asked for when a day can only be month first', () => {
    expect(column('04/01/2024', '04/25/2024').dates()).toMatchObject({ question: 'MONTH_FIRST', example: '04/25/2024', reading: { order: 'MDY' } });
    expect(column('04/01/2024', '04/25/2024').dates('DMY').reading.order).toBe('DMY');
    expect(column('25/04/2024', '04/25/2024').dates()).toMatchObject({ question: 'MIXED', reading: { order: 'DMY' } });
    expect(column('01/04/2024', '25/04/2024').dates()).toMatchObject({ question: null, reading: { order: 'DMY' } });
  });

  it('sees day numbers of Excel, and leaves sums and totals alone', () => {
    expect(column('45383', '45384', '10,000.00').dates().reading.serials).toBe(true);
    expect([column('01/04/2024', '02/04/2024'), column('01/04/2024', '13/04/2024'), column('13/04/2024', '04/13/2024')].map((one) => one.dates().reading.settled)).toEqual([false, true, false]);
    expect(column('10424', '250424').dates().reading.serials).toBe(false);
    expect(column('01/04/2024', '02/04/2024', '45383').dates().reading.serials).toBe(false);
  });

  it('notices what Excel swapped: days up to 12 are stored as dates, the others stayed text', () => {
    expect(column('2024-01-04', '2024-02-04', '13/04/2024', '14/04/2024').dates().swapped).toBe(true);
    expect(column('2024-04-01', '2024-04-13', '14/04/2024').dates().swapped).toBe(false);
  });
});
