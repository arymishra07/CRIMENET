import { describe, expect, it } from 'bun:test';
import { canonical, says, typedValues } from './typed-values.js';

const found = (text: string) => typedValues(text).map((v) => `${v.label ? `${v.label} ` : ''}${v.kind}: ${v.value}`);

describe('values in a text', () => {
  it('are kept as written, zeros, labels and Hindi digits included', () => {
    expect(found('GD No. 0028 and FIR No. 0042/2025, mobile +91-98765 01234')).toEqual([
      'GD No reference: 0028', 'FIR No reference: 0042/2025', 'phone: +91-98765 01234',
    ]);
    expect(found('खाता 00912345678012, रु. ४०,००० दिनांक 05-02-2025 समय 18:10')).toEqual([
      'account: 00912345678012', 'amount: ४०,०००', 'date: 05-02-2025', 'time: 18:10',
    ]);
    expect(found('Closing 1,25,500.50 after -2,000.00 and 780.00; Rs.500/- due')).toEqual([
      'amount: 1,25,500.50', 'amount: -2,000.00', 'amount: 780.00', 'amount: 500',
    ]);
  });

  it('are sections of law only when the text says so', () => {
    expect(found('u/s 303(2), 317 BNS and धारा 379')).toEqual(['section: 303(2), 317', 'section: 379']);
    expect(found('300 people, room 12, 2023')).toEqual([]);
  });

  it('include a date somebody left open', () => {
    expect(found('on XX/02/2025 or 5.2.2025')).toEqual(['date: XX/02/2025', 'date: 5.2.2025']);
    expect(found('1/2/3 and 40/40/2025')).toEqual([]);
  });
});

describe('the same value', () => {
  it('may be set in another way', () => {
    expect(canonical('amount', '₹ 85,000.00')).toBe(canonical('amount', '85000'));
    expect(canonical('phone', '+91-98765 01234')).toBe(canonical('phone', '9876501234'));
    expect(canonical('text', 'आशा  देवी.')).toBe(canonical('text', 'आशा देवी'));
    expect(says('Rs.85,000/-', 'amount', '85,000')).toBe(true);
    expect(says('No.0042', 'number', '0042')).toBe(true);
  });

  it('is not one with other zeros, more digits, another sign or another word', () => {
    expect(says('42', 'number', '0042')).toBe(false);
    expect(says('185,000', 'amount', '85,000')).toBe(false);
    expect(says('85,000.50', 'amount', '85,000')).toBe(false);
    expect(says('2,000', 'amount', '-2,000')).toBe(false);
    expect(says('912345678012', 'account', '00912345678012')).toBe(false);
    expect(says('उषा देवी', 'text', 'आशा देवी')).toBe(false);
  });
});
