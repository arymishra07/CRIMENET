import { expect, test, describe } from 'bun:test';
import { parseIndianAmount, parseDrCrDirection } from './normalise-amount.js';

describe('normalise-amount', () => {
  test('parses lakh grouping', () => {
    const d = parseIndianAmount('1,25,000.50');
    expect(d?.toString()).toBe('125000.5');
  });

  test('parses negative with parentheses', () => {
    const d = parseIndianAmount('(50,000)');
    expect(d?.toString()).toBe('-50000');
  });

  test('parses Dr/Cr suffix correctly', () => {
    const d = parseIndianAmount('10,000.00 Cr');
    expect(d?.toString()).toBe('10000'); // parseIndianAmount doesn't flip sign
  });

  test('strips currency symbol', () => {
    const d = parseIndianAmount('₹ 1,500.00');
    expect(d?.toString()).toBe('1500');
  });

  test('parseDrCrDirection', () => {
    expect(parseDrCrDirection('DR')).toBe('DEBIT');
    expect(parseDrCrDirection('Cr')).toBe('CREDIT');
    expect(parseDrCrDirection('other')).toBeNull();
  });
});
