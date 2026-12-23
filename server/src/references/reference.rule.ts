/**
 * What one field of a file says beside an authorised reference. A field the reference does not cover is told
 * apart from one that matches, and a reference that could not be confirmed never gives a pass.
 */
import type { SignatureReport } from '../evidence/signature-report.js';
import type { FindingOutcome } from '../generated/prisma/client.js';
import { plainDigits } from '../parsers/pdf/typed-values.js';

export const REFERENCE_RULE = { id: 'authorised-reference', version: '1' } as const;

export const REASONS = {
  NOT_SIGNED: 'The reference has no digital signature, so nothing in the file shows who issued it.',
  NOT_CHECKED: 'The signature of the reference could not be checked just now. Try again later.',
  SIGNATURE_UNCLEAR: 'A signature in the reference could not be read, or the file holds signature data that nothing leads to.',
  NO_TRUST_DATA: 'This server has no list of approved issuers, so the issuer could not be confirmed.',
  ISSUER_UNKNOWN: 'The issuer is not on this server\u2019s list of approved issuers.',
  ISSUER_NOT_CONFIRMED: 'The certificate behind the signature could not be confirmed.',
  CANCELLATION_UNKNOWN: 'It could not be found out whether the certificate was cancelled.',
  CANCELLED: 'The issuer has cancelled the certificate behind the signature.',
  CHANGED: 'The reference was changed after it was signed, or its signature does not hold.',
  PARTLY_SIGNED: 'The signature does not cover the whole reference.',
  TEST_ISSUER: 'The reference is signed by a test issuer. A test is no verification on this server.',
  NOT_IN_REFERENCE: 'The recorded value was not found in the text of the reference.',
  NOT_IN_FILE: 'The value was typed by an officer and was not found in the text of the file.',
} as const;
export type ReasonCode = keyof typeof REASONS;

export interface Standing {
  state: 'CONFIRMED' | 'NOT_SIGNED' | 'NOT_CONFIRMED';
  reasons: ReasonCode[];
  /** Signed with a certificate that says of itself that it is not real. */
  test: boolean;
  signer: { name: string | null; issuer: string | null; certificateSha256: string } | null;
}

type Signature = SignatureReport['signatures'][number];

function doubts({ bytes, trust, revocation, changes, coverage, problem }: Signature): ReasonCode[] {
  if (problem) return ['SIGNATURE_UNCLEAR'];
  const found: ReasonCode[] = [];
  if (bytes !== 'INTACT' || !['NONE', 'PERMITTED'].includes(changes.state)) found.push('CHANGED');
  if (coverage?.state !== 'WHOLE_FILE' && coverage?.state !== 'WHOLE_REVISION') found.push('PARTLY_SIGNED');
  if (trust.state === 'NO_TRUST_DATA') found.push('NO_TRUST_DATA');
  else if (trust.state === 'UNKNOWN_ISSUER') found.push('ISSUER_UNKNOWN');
  else if (trust.state !== 'TRUSTED') found.push('ISSUER_NOT_CONFIRMED');
  else if (['REVOKED', 'REVOKED_LATER'].includes(revocation.state)) found.push('CANCELLED');
  else if (revocation.state !== 'NOT_REVOKED') found.push('CANCELLATION_UNKNOWN');
  return found;
}

/** `report` is null when the check itself did not work: that is not known, and not the same as unsigned. */
export function standingOf(report: SignatureReport | null, testAllowed: boolean): Standing {
  if (!report) return { state: 'NOT_CONFIRMED', reasons: ['NOT_CHECKED'], test: false, signer: null };
  const signatures = report.signatures.filter(({ kind }) => kind === 'SIGNATURE');
  const signer = signatures.find((signature) => signature.signer)?.signer ?? null;
  const told = signer && { name: signer.name, issuer: signer.issuer, certificateSha256: signer.certificateSha256 };
  const test = signatures.some(({ signer: who, trust }) => [who?.name, who?.issuer, trust.anchor].some((name) => name?.toUpperCase().includes('NOT REAL')));
  if (signatures.length === 0 && !report.looseSignatureData) return { state: 'NOT_SIGNED', reasons: ['NOT_SIGNED'], test, signer: told };
  const reasons = [...new Set([
    ...(report.looseSignatureData ? ['SIGNATURE_UNCLEAR' as const] : []), ...signatures.flatMap(doubts), ...(test && !testAllowed ? ['TEST_ISSUER' as const] : []),
  ])].sort();
  return { state: reasons.length ? 'NOT_CONFIRMED' : 'CONFIRMED', reasons, test, signer: told };
}

/** Spaces, letter case and Hindi digits do not count; every other sign does. A date may be written with other separators. */
export function plainValue(value: string): string {
  const text = plainDigits(value.normalize('NFKC')).replace(/\s+/g, ' ').trim().toLowerCase();
  const date = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  return date ? `${date[3]}-${date[2]!.padStart(2, '0')}-${date[1]!.padStart(2, '0')}` : text;
}
/** "Passport No." and "passport no" are one field. */
export const plainField = (field: string): string => field.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

export type FieldState = 'MATCHES' | 'DIFFERS' | 'NOT_COVERED';
export interface FieldResult { state: FieldState; outcome: FindingOutcome; says: string; reasons: ReasonCode[] }

export function compareField(
  subject: { value: string; found: boolean },
  reference: { value: string; found: boolean } | null,
  standing: Standing,
): FieldResult {
  if (!reference) return { state: 'NOT_COVERED', outcome: 'UNVERIFIED', says: 'Not covered by the reference. It says nothing about this field.', reasons: [] };
  const state = plainValue(subject.value) === plainValue(reference.value) ? 'MATCHES' : 'DIFFERS';
  const reasons: ReasonCode[] = [...standing.reasons, ...(reference.found ? [] : ['NOT_IN_REFERENCE' as const]), ...(subject.found ? [] : ['NOT_IN_FILE' as const])];
  if (reasons.length > 0) {
    const outcome = standing.state === 'NOT_SIGNED' ? 'UNVERIFIED' : 'INCONCLUSIVE';
    return { state, outcome, reasons, says: `${state === 'MATCHES' ? 'The same as' : 'Not the same as'} in the reference, but this is not verified.` };
  }
  const what = standing.test ? 'the TEST reference. This is a test and no real verification' : 'the verified reference';
  return state === 'MATCHES' ? { state, outcome: 'SUPPORTED', says: `Matches ${what}.`, reasons } : { state, outcome: 'CONTRADICTED', says: `Differs from ${what}.`, reasons };
}

/** What a person should do now about a field beside a reference. */
export function referenceStep({ state, reasons = [] }: { state?: unknown; reasons?: Array<{ code: string }> }): string | null {
  if (state === 'NOT_COVERED') return 'The reference says nothing about this field. Check it in another way, or ask the agency for an answer that names it.';
  const has = (...codes: ReasonCode[]) => reasons.some(({ code }) => (codes as string[]).includes(code));
  if (has('TEST_ISSUER')) return 'This was a test. Bring in the real answer of the agency.';
  if (has('CHANGED', 'CANCELLED', 'PARTLY_SIGNED', 'SIGNATURE_UNCLEAR')) return 'Do not rely on this reference. Ask the agency for a new one, through an address or number you know from elsewhere.';
  if (has('NOT_SIGNED')) return 'Ask the agency whether it sent this answer, through an address or number you know from elsewhere.';
  if (has('NOT_CHECKED')) return 'Compare again later, when the signature can be checked.';
  if (has('NO_TRUST_DATA', 'ISSUER_UNKNOWN', 'ISSUER_NOT_CONFIRMED', 'CANCELLATION_UNKNOWN')) return 'Have an administrator look at the approved issuers and their lists of cancelled certificates, then compare again.';
  if (has('NOT_IN_REFERENCE', 'NOT_IN_FILE')) return 'Look for the value on the page yourself. If it was typed in wrongly, record it again and compare again.';
  return null;
}

export const LIMITS = [
  'An officer brought this reference in. This system asked no agency and has no connection to one.',
  'A confirmed signature shows who holds the certificate, not that this person was allowed to speak for the agency.',
  'Only the fields named here were compared. Nothing is said about the rest of either file.',
] as const;
