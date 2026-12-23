import { describe, expect, it } from 'bun:test';
import { checkCalculation } from './calculation.js';

const says = (text: string) => {
  const done = checkCalculation(text);
  return done.ok ? done.says : `NO: ${done.problem}`;
};

describe('a calculation an officer typed', () => {
  it('that is wrong comes back with what is right', () => {
    expect(checkCalculation('2+2=5')).toEqual({ ok: true, steps: ['2 + 2 = 4'], holds: false, says: '2 + 2 = 4, not 5', numbers: ['2', '2', '5'] });
    expect(says('1,05,000 + 18,900 = 1,23,800')).toBe('1,05,000 + 18,900 = 1,23,900, not 1,23,800');
  });

  it('is worked out exactly, step by step, with x before + and brackets first', () => {
    expect(checkCalculation('(340 x 211.86) + 12,966.10 - 0.50 = 84,998')).toMatchObject({
      holds: true, steps: ['340 x 211.86 = 72,032.40', '72,032.40 + 12,966.10 = 84,998.50', '84,998.50 - 0.50 = 84,998'],
    });
    expect(says('2 + 3 x 4 = 14')).toBe('2 + 3 x 4 = 14');
    expect(says('(2 + 3) x 4 = 20')).toBe('(2 + 3) x 4 = 20');
    expect(says('10 - 4 - 3 = 3')).toBe('10 - 4 - 3 = 3');
    expect(says('0.1 + 0.2 = 0.3')).toBe('0.10 + 0.20 = 0.30');
    expect(says('1.05 x 1.05 = 1.1025')).toStartWith('NO:');
    expect(says('5 - 8 = -3')).toBe('5 - 8 = -3');
    expect(says('4 = 2 + 2')).toBe('4 = 4');
    // More than a floating-point number can hold.
    expect(says('9,00,71,99,25,47,40,993 + 1 = 9,00,71,99,25,47,40,994')).toBe('9,00,71,99,25,47,40,993 + 1 = 9,00,71,99,25,47,40,994');
  });

  it('is refused when it is anything but numbers, + - x and brackets', () => {
    for (const text of ['', '4 = 4', '2 + 2', '2 + 2 = 4 = 4', '2 + = 2', '(2 + 2 = 4', '2 2 = 4', '10 / 2 = 5', 'process.exit(1) = 1', '2 ** 2 = 4', '1e3 + 1 = 1001', '85.000 + 1 = 86', '1,2,3 + 1 = 124', `${'('.repeat(150)}2 = 2`, `${'1+'.repeat(150)}1 = 151`]) {
      expect(says(text)).toStartWith('NO:');
    }
  });
});
