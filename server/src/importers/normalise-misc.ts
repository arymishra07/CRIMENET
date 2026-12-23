// Miscellaneous Indian-format normalisers: vehicle plates, IFSC, VPA, UPI narration.

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const VPA_RE = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9]+$/;

// Normalise Indian vehicle plate: remove spaces, uppercase.
// Format: XX-00-XX-0000 (new), XX-00-X-0000 or XA-00-X-0000 variants.
export function normaliseVehiclePlate(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]/g, '');
}

// Validate IFSC code.
export function validateIfsc(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  return IFSC_RE.test(s) ? s : null;
}

// Validate UPI VPA (Virtual Payment Address).
export function parseVpa(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  return VPA_RE.test(s) ? s : null;
}

// Extract counterparty info from a bank narration string.
// This is a generic parser -- bank-specific parsers can extend this.
export interface CounterpartyInfo {
  vpa?: string | null;
  upiRef?: string | null;
  neftRef?: string | null;
  rtgsRef?: string | null;
  impsRef?: string | null;
  counterpartyName?: string | null;
  mode: 'UPI' | 'NEFT' | 'RTGS' | 'IMPS' | 'CHEQUE' | 'ATM' | 'OTHER';
}

export function extractCounterparty(narration: string): CounterpartyInfo {
  const n = narration.trim();
  const upper = n.toUpperCase();

  // UPI: look for VPA pattern
  const vpaMatch = n.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9]+)/);
  const vpa = vpaMatch ? vpaMatch[1]!.toLowerCase() : null;

  // UPI reference: UPI/XXXXX/... or UPI Ref No
  const upiRefMatch = n.match(/UPI[/\s-]?(?:REF(?:ERENCE)?(?:\s*NO\.?)?[/\s-]?)?(\d{12,22})/i);
  const upiRef = upiRefMatch ? upiRefMatch[1]! : null;

  // NEFT reference: NEFT/XXXXX or N followed by digits
  const neftRefMatch = n.match(/NEFT[/\s-]?(?:REF[/\s-]?)?(\w{8,22})/i);
  const neftRef = neftRefMatch ? neftRefMatch[1]! : null;

  // RTGS
  const rtgsRefMatch = n.match(/RTGS[/\s-]?(?:REF[/\s-]?)?(\w{8,22})/i);
  const rtgsRef = rtgsRefMatch ? rtgsRefMatch[1]! : null;

  // IMPS
  const impsRefMatch = n.match(/IMPS[/\s-]?(?:REF[/\s-]?)?(\d{8,22})/i);
  const impsRef = impsRefMatch ? impsRefMatch[1]! : null;

  // Determine mode
  let mode: CounterpartyInfo['mode'] = 'OTHER';
  if (upper.includes('UPI')) mode = 'UPI';
  else if (upper.includes('NEFT')) mode = 'NEFT';
  else if (upper.includes('RTGS')) mode = 'RTGS';
  else if (upper.includes('IMPS')) mode = 'IMPS';
  else if (upper.includes('ATM') || upper.includes('CASH')) mode = 'ATM';
  else if (upper.includes('CHQ') || upper.includes('CHEQUE') || upper.includes('CLEARING')) mode = 'CHEQUE';

  return { vpa, upiRef, neftRef, rtgsRef, impsRef, counterpartyName: null, mode };
}
