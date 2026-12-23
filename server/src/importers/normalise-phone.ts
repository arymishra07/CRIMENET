// Phone number normalisation for Indian CDR/bank data.
// Uses libphonenumber-js with default region IN.
import { parsePhoneNumber, isValidPhoneNumber, type CountryCode } from 'libphonenumber-js';
import { isValidPhoneNumber as isValidStrictly } from 'libphonenumber-js/max';

// IMEI Luhn check (15-digit).
export function isValidImei(imei: string): boolean {
  if (!/^\d{14,15}$/.test(imei)) return false;
  const digits = imei.split('').map(Number);
  let sum = 0;
  for (let i = 0; i < digits.length - 1; i++) {
    let d = digits[i]!;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d!;
  }
  return (sum + digits[digits.length - 1]!) % 10 === 0;
}

// IMSI validation: Indian MCC 404 or 405 (15 digits).
export function isValidImsi(imsi: string): boolean {
  if (!/^\d{15}$/.test(imsi)) return false;
  return imsi.startsWith('404') || imsi.startsWith('405');
}

// Normalise phone number to E.164.
// Returns null if unparseable; returns "SENDER:<raw>" for alphanumeric SMS senders.
// `country`: whose number it is when no country code is written.
export function normalisePhone(raw: string, country: CountryCode = 'IN'): string | null {
  if (!raw || raw.trim() === '') return null;
  const s = raw.trim();

  // Alphanumeric SMS sender IDs (e.g. "HDFCBK", "AXISBK")
  if (/^[A-Z]{2,11}$/i.test(s) && !/^\d+$/.test(s)) {
    return 'SENDER:' + s.toUpperCase();
  }

  // Strip common formatting
  let cleaned = s.replace(/[\s\-().]/g, '');

  if (country === 'IN') {
    // Indian trunk prefix: leading 0 before 10-digit number
    if (/^0\d{10}$/.test(cleaned)) {
      cleaned = '+91' + cleaned.slice(1);
    }
    // Indian country code without +
    if (/^91\d{10}$/.test(cleaned)) {
      cleaned = '+' + cleaned;
    }
  }

  try {
    const parsed = parsePhoneNumber(cleaned, country);
    // The short rules take nearly everything that begins with 1 for an Indian number, so a caller
    // from America written without the + became "+91 1...". The full rules know which ones exist.
    const isValid = parsed?.country === 'IN' && parsed.nationalNumber.startsWith('1') ? isValidStrictly : isValidPhoneNumber;
    if (parsed && isValid(cleaned, country)) {
      return parsed.format('E.164');
    }
  } catch {
    // fall through
  }

  // A number written with its country code but without the +. A short one is not: adding a +
  // turned a mistyped Indian number into some other country's.
  if (cleaned.replace(/^\+/, '').length <= 10 && !cleaned.startsWith('+')) return null;
  try {
    const withPlus = '+' + cleaned.replace(/^\+/, '');
    const parsed = parsePhoneNumber(withPlus);
    if (parsed && parsed.isValid()) {
      return parsed.format('E.164');
    }
  } catch {
    // fall through
  }

  return null;
}
