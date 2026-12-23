import { expect, test, describe } from 'bun:test';
import { normalisePhone, isValidImei, isValidImsi } from './normalise-phone.js';

describe('normalise-phone', () => {
  test('trunk 0 handled', () => {
    expect(normalisePhone('09876543210')).toBe('+919876543210');
  });

  test('91 handled', () => {
    expect(normalisePhone('919876543210')).toBe('+919876543210');
  });

  test('a foreign number written without its + is not made an Indian one', () => {
    expect(normalisePhone('12025550143')).toBe('+12025550143');
    // Neither a whole Indian number nor a whole foreign one.
    expect(normalisePhone('172555014')).toBeNull();
  });

  test('Indian numbers that begin with 1 stay Indian', () => {
    expect(normalisePhone('1204567890')).toBe('+911204567890'); // landline in Noida
    expect(normalisePhone('18001234567')).toBe('+9118001234567'); // toll-free
  });

  test('ten digits belong to the country the officer names, India unless told otherwise', () => {
    expect(normalisePhone('7035550143')).toBe('+917035550143');
    expect(normalisePhone('7035550143', 'US')).toBe('+17035550143');
    expect(normalisePhone('+919876543210', 'US')).toBe('+919876543210');
    // The rules for a leading 0 and a leading 91 are Indian ones.
    expect(normalisePhone('09876543210', 'US')).toBeNull();
  });

  test('alphanumeric SMS sender handled', () => {
    expect(normalisePhone('HDFCBK')).toBe('SENDER:HDFCBK');
    expect(normalisePhone('AXISBK')).toBe('SENDER:AXISBK');
  });

  test('isValidImei', () => {
    expect(isValidImei('359999000000001')).toBe(false); // bad luhn
    expect(isValidImei('359999000000000')).toBe(true); // example valid
  });

  test('isValidImsi', () => {
    expect(isValidImsi('404990000000000')).toBe(true);
    expect(isValidImsi('310150123456789')).toBe(false); // non-Indian
  });
});
