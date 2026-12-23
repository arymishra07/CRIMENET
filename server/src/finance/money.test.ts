import { describe, expect, it } from 'bun:test';
import { amountInWords } from './amount-words.js';
import { decimalText, formatMoney, parseMoney, roundToWhole } from './money.js';

const minor = (raw: string) => {
  const read = parseMoney(raw);
  return read.ok ? read.minor : read.problem;
};

/** The same numbers on every run: a failure can be repeated. */
function* numbers(count: number, below: bigint): Generator<bigint> {
  let state = 20261223n;
  for (let i = 0; i < count; i++) {
    state = (state * 6364136223846793005n + 1442695040888963407n) % (1n << 64n);
    yield (state >> 8n) % below;
  }
}
const western = (whole: string) => whole.replace(/\B(?=(\d{3})+$)/g, ',');
const indian = (whole: string) => (whole.length > 3 ? `${whole.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',')},${whole.slice(-3)}` : whole);
const hindi = (text: string) => text.replace(/\d/g, (digit) => String.fromCharCode(0x0966 + Number(digit)));

describe('reading an amount', () => {
  it('knows Indian and western grouping, the rupee in its usual forms and the "/-" ending', () => {
    for (const raw of [
      '85000', '85,000', '85,000.00', '85,000.0', '₹85,000', '₹ 85,000/-', 'Rs. 85,000', 'Rs.85,000/- only', 'INR 85,000.00', '85,000 INR',
      'रु. ८५,०००', '₹ ८५,०००.००', ' ₹\u00a085,000 ',
    ]) {
      expect(`${raw}: ${minor(raw)}`).toBe(`${raw}: 8500000`);
    }
    expect(minor('1,00,000')).toBe(minor('100,000'));
    expect(minor('1,23,45,678.90')).toBe(1234567890n);
    expect(minor('12,345,678.90')).toBe(1234567890n);
    expect(minor('0.05')).toBe(5n);
  });

  it('says which currency is written, and none when none or an unclear one is', () => {
    const currency = (raw: string) => {
      const read = parseMoney(raw);
      return read.ok ? read.currency : read.problem;
    };
    expect(currency('₹ 5')).toBe('INR');
    expect(currency('Rs 5')).toBe('INR');
    expect(currency('USD 5.00')).toBe('USD');
    expect(currency('€5')).toBe('EUR');
    expect(currency('5')).toBeNull();
    expect(currency('$5')).toBeNull(); // US, Australian, Singapore ...
    expect(currency('INR 5 USD')).toBe('CURRENCY_UNCLEAR');
    expect(currency('XYZ 5')).toBe('NOT_AN_AMOUNT');
  });

  it('keeps minus signs, brackets and credit or debit marks', () => {
    expect(minor('-1,250.50')).toBe(-125050n);
    expect(minor('₹ −500')).toBe(-50000n);
    expect(minor('-₹500')).toBe(-50000n);
    expect(minor('(₹ 1,250.50)')).toBe(-125050n);
    expect(parseMoney('1,250.50 CR')).toEqual({ ok: true, minor: 125050n, currency: null, entry: 'CREDIT' });
    expect(parseMoney('₹ 1,250.50 Dr.')).toEqual({ ok: true, minor: 125050n, currency: 'INR', entry: 'DEBIT' });
    expect(parseMoney('500')).toMatchObject({ entry: null });
  });

  it('leaves everything unclear unknown, with the reason', () => {
    const cases: Array<[string, string]> = [
      ['', 'EMPTY'], ['-', 'EMPTY'], ['—', 'EMPTY'],
      ['85.000', 'SEPARATOR_UNCLEAR'], ['1.234,56', 'SEPARATOR_UNCLEAR'], ['12.34.56', 'SEPARATOR_UNCLEAR'], ['85,000.000', 'SEPARATOR_UNCLEAR'],
      ['1,23', 'GROUPING_WRONG'], ['12,34,5678', 'GROUPING_WRONG'], ['123,45,678', 'GROUPING_WRONG'], ['1,2345', 'GROUPING_WRONG'], [',500', 'GROUPING_WRONG'],
      ['1,00,000,000', 'GROUPING_WRONG'], ['0,85,000', 'GROUPING_WRONG'], ['085000', 'GROUPING_WRONG'],
      ['85 000', 'NOT_AN_AMOUNT'], ['85,O00', 'NOT_AN_AMOUNT'], ['85,000-90,000', 'NOT_AN_AMOUNT'], ['about 85,000', 'NOT_AN_AMOUNT'],
      ['8.5e4', 'NOT_AN_AMOUNT'], ['2.5 lakh or so', 'NOT_AN_AMOUNT'], ['₹ XX,000', 'NOT_AN_AMOUNT'], ['८5,000', 'NOT_AN_AMOUNT'], ['Infinity', 'NOT_AN_AMOUNT'],
      ['(-500)', 'SIGN_UNCLEAR'], ['-500 CR', 'SIGN_UNCLEAR'], ['(500) DR', 'SIGN_UNCLEAR'], ['500-', 'SIGN_UNCLEAR'], ['500 CR DR', 'SIGN_UNCLEAR'], ['--500', 'SIGN_UNCLEAR'],
      ['(500', 'NOT_AN_AMOUNT'],
    ];
    for (const [raw, problem] of cases) expect(`${raw}: ${minor(raw)}`).toBe(`${raw}: ${problem}`);
  });
});

describe('other everyday ways of writing an amount', () => {
  it('knows lakh and crore, in English and Hindi, and keeps how exact the writing is', () => {
    const cases: Array<[string, bigint, bigint]> = [
      ['Rs 1.25 lakh', 12500000n, 100000n], ['₹ 2 crore', 2000000000n, 1000000000n], ['INR 2.5 Lakhs only', 25000000n, 1000000n], ['3 lacs', 30000000n, 10000000n],
      ['₹ १.२५ लाख', 12500000n, 100000n], ['2 करोड़ रुपये', 2000000000n, 1000000000n], ['Rs. 1 crore 25 lakh', 1250000000n, 10000000n], ['1.2345678 lakh', 12345678n, 1n],
    ];
    for (const [raw, value, step] of cases) expect([raw, parseMoney(raw)]).toMatchObject([raw, { ok: true, minor: value, step }]);
    expect(parseMoney('1,25,000')).not.toHaveProperty('step');
  });

  it('takes "only" behind a sum, paise written as -00, and spaces as grouping', () => {
    for (const raw of ['INR 1,25,000 only', 'Rs. 1,25,000.00/- Only', '₹ १,२५,००० मात्र', 'Rs. 125000-00', '1 25 000.00', '₹ 1 25 000', '125 000.00', 'INR 125 000']) {
      expect(`${raw}: ${minor(raw)}`).toBe(`${raw}: 12500000`);
    }
  });

  it('takes a minus behind the paise and one in brackets in front', () => {
    expect(minor('INR 4,500.00-')).toBe(-450000n);
    expect(minor('4,500.50 -')).toBe(-450050n);
    expect(minor('(-)0.22')).toBe(-22n);
    expect(minor('(-) Rs. 1,500.00')).toBe(-150000n);
  });

  it('takes the sum in words behind the figures only when both say the same', () => {
    for (const raw of [
      'Rs. 85,000/- (Rupees Eighty Five Thousand only)', '₹85,000.00 (Rs. eighty-five thousand)', 'INR 85,000 (INR Eighty Five Thousand Only)', '₹ ८५,००० (पचासी हज़ार रुपये मात्र)',
      '₹ 85,000 (रुपये पचासी हजार)',
    ]) expect(`${raw}: ${minor(raw)}`).toBe(`${raw}: 8500000`);
    expect(minor('Rs 12,34,567.89 (Rupees Twelve Lakh Thirty Four Thousand Five Hundred and Sixty Seven and Eighty Nine Paise only)')).toBe(123456789n);
    expect(minor('Rs 1,00,250.40 (Rupees one lakh two hundred fifty and paise forty)')).toBe(10025040n);
    for (const raw of ['Rs 85,000 (Rupees Eighty Thousand only)', 'Rs 85,000 (Rupees Eigthy Five Thousand)', 'Rs 12,34,567.89 (Rupees twelve lakh)', '₹ 85,000 (पच्चीस हज़ार रुपये)']) {
      expect(`${raw}: ${minor(raw)}`).toBe(`${raw}: WORDS_DIFFERENT`);
    }
  });

  it('leaves what can still be read in two ways unknown', () => {
    const cases: Array<[string, string]> = [
      ['85 000', 'NOT_AN_AMOUNT'], ['Rs 85 00', 'NOT_AN_AMOUNT'], ['1 2 500.00', 'NOT_AN_AMOUNT'], ['45 1,500.00', 'NOT_AN_AMOUNT'], ['500-50', 'NOT_AN_AMOUNT'], ['10-20', 'NOT_AN_AMOUNT'],
      ['-4,500.00-', 'SIGN_UNCLEAR'], ['4,500.00- CR', 'SIGN_UNCLEAR'], ['4,500-', 'SIGN_UNCLEAR'], ['(-)(500)', 'SIGN_UNCLEAR'],
      ['1,25 lakh', 'GROUPING_WRONG'], ['about 1.25 lakh', 'NOT_AN_AMOUNT'], ['25 lakh 1 crore', 'NOT_AN_AMOUNT'], ['1.25 lakh crore', 'NOT_AN_AMOUNT'], ['1.234567891 lakh', 'SEPARATOR_UNCLEAR'],
      ['1.5 crore 25 lakh', 'NOT_AN_AMOUNT'], ['lakh', 'NOT_AN_AMOUNT'], ['Rs 5,000 (approx)', 'NOT_AN_AMOUNT'], ['85.000 only', 'SEPARATOR_UNCLEAR'], ['85.000/-', 'SEPARATOR_UNCLEAR'],
    ];
    for (const [raw, problem] of cases) expect(`${raw}: ${minor(raw)}`).toBe(`${raw}: ${problem}`);
  });
});

describe('an amount in words', () => {
  it('is read whole or not at all', () => {
    const cases: Array<[string, bigint | null]> = [
      ['Rupees One Lakh Twenty Three Thousand Nine Hundred Only', 12390000n], ['twelve hundred rupees', 120000n], ['Rs. Two crore five lakh and one only', 2050000100n],
      ['One million two hundred thousand', 120000000n], ['Nineteen Rupees and Five Paise', 1905n], ['एक लाख तेईस हज़ार नौ सौ रुपये मात्र', 12390000n], ['रुपये बारह सौ पचास मात्र', 125000n],
      ['two five', null], ['twenty twelve', null], ['hundred', null], ['five thousand two lakh', null], ['Rupees ten dollars', null], ['', null], ['only', null], ['साढ़े तीन हज़ार', null], ['two and a half lakh', null],
    ];
    for (const [text, value] of cases) expect([text, amountInWords(text)]).toEqual([text, value]);
  });
});

describe('for any amount', () => {
  const sample = [...numbers(400, 10n ** 15n), ...numbers(200, 100_000n), 0n, 1n, 99n, 100n, 99_999_99n, 1_00_000_00n];

  it('every correct way of writing it gives the same minor units', () => {
    for (const value of sample) {
      const [whole, cents] = [String(value / 100n), String(value % 100n).padStart(2, '0')];
      for (const written of [whole, western(whole), indian(whole)].flatMap((w) => [`${w}.${cents}`, `INR ${w}.${cents}`, hindi(`₹${w}.${cents}`)])) {
        expect(`${written}: ${minor(written)}`).toBe(`${written}: ${value}`);
      }
      expect(minor(`(${indian(whole)}.${cents})`)).toBe(-value);
    }
  });

  it('what is shown and stored reads back as the same amount', () => {
    for (const value of sample.flatMap((v) => [v, -v])) {
      expect(parseMoney(formatMoney({ minor: value, currency: 'INR' }))).toEqual({ ok: true, minor: value, currency: 'INR', entry: null });
      expect(minor(decimalText(value))).toBe(value);
    }
  });

  it('moving a comma never gives another amount', () => {
    for (const value of numbers(200, 10n ** 12n)) {
      const written = indian(String(value));
      for (let at = 1; at < written.length; at++) {
        const moved = written.replaceAll(',', '');
        const read = minor(`${moved.slice(0, at)},${moved.slice(at)}`);
        expect(typeof read === 'string' || read === value * 100n).toBe(true);
      }
    }
  });
});

describe('showing an amount', () => {
  it('groups the Indian way and always shows both places', () => {
    const inr = (value: bigint) => formatMoney({ minor: value, currency: 'INR' });
    expect(inr(8500000n)).toBe('INR 85,000.00');
    expect(inr(123456789005n)).toBe('INR 1,23,45,67,890.05');
    expect(inr(-6000000n)).toBe('INR -60,000.00');
    expect(inr(7n)).toBe('INR 0.07');
  });
});

describe('rounding to a whole unit', () => {
  it('rounds half away from zero', () => {
    expect([8499949n, 8499950n, 8500049n, 8500050n, -150n, -149n, 0n].map(roundToWhole)).toEqual([
      8499900n, 8500000n, 8500000n, 8500100n, -200n, -100n, 0n,
    ]);
  });
});
