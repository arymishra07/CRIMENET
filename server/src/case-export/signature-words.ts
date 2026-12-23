/** What the signatures of an original PDF show, in words. The same answers as on screen, and no overall verdict. */
import type { SignatureCheck } from '../evidence/signature-report.js';

type Signature = NonNullable<SignatureCheck['report']>['signatures'][number];

export const SIGNATURE_LIMITS = [
  'A signature shows that a file was not changed since signing. It does not show that what the file says is true.',
  'Software cannot tell whether the person named in a certificate was allowed to sign.',
  'The signatures belong to the original file. The redacted copy in this package is not signed by them.',
] as const;

const BYTES: Record<Signature['bytes'], string> = {
  INTACT: 'The signed part is unchanged since it was signed.',
  CHANGED: 'The signed part was CHANGED since it was signed.',
  INVALID: 'The signature does not fit its certificate, so it proves nothing.',
  WEAK_METHOD: 'The signed part matches, but by an old method that can be forged, so this proves little.',
  NOT_CHECKED: 'The signed part was not checked.',
};
const ISSUER: Record<Signature['trust']['state'], string> = {
  TRUSTED: 'The issuer is on this server\u2019s list of approved issuers.',
  NO_TRUST_DATA: 'The issuer is not confirmed: this server has no list of approved issuers.',
  UNKNOWN_ISSUER: 'The issuer is not confirmed: it is not on this server\u2019s list of approved issuers.',
  EXPIRED: 'Not confirmed: the certificate has expired, and no approved timestamp shows it was used before that.',
  NOT_FOR_SIGNING: 'Not confirmed: the certificate was not made for signing documents.',
  WEAK_METHOD: 'Not confirmed: the signature or its certificate uses an old method that can be forged.',
  CHAIN_BROKEN: 'Not confirmed: the certificate does not lead correctly to an approved issuer.',
  NOT_CHECKED: 'The issuer was not checked.',
};
const CANCELLED: Record<Signature['revocation']['state'], string> = {
  NOT_REVOKED: 'The certificate was not cancelled, by the lists at hand.',
  REVOKED: 'The issuer CANCELLED the certificate.',
  REVOKED_LATER: 'The issuer cancelled the certificate after it was used here.',
  NO_INFORMATION: 'It is not known whether the certificate was cancelled: no list is at hand.',
  NOT_USABLE: 'It is not known whether the certificate was cancelled: the lists at hand are out of date or incomplete.',
  NOT_CHECKED: 'Whether the certificate was cancelled was not checked, because the issuer is not confirmed.',
};
const LATER: Record<Signature['changes']['state'], string> = {
  NONE: 'Nothing was added after signing.',
  PERMITTED: 'Only additions that a signed file allows were made after signing.',
  NOT_PERMITTED: 'The file was changed after signing in a way a signed file does not allow.',
  NOT_DETERMINED: 'Whether the file was changed after signing is not known.',
};
const PART = 'The signature covers only a part of the file, or does not say correctly which part.';

export interface SignatureFacts {
  state: SignatureCheck['state'] | 'UNSIGNED';
  says: string[];
  signatures: Array<{ nameInCertificate: string | null; says: string[] }>;
  doesNotSay: readonly string[];
}

export function signatureWords({ bytes, trust, revocation, changes, coverage, problem }: Signature): string[] {
  if (problem) return ['This signature could not be checked. Nothing is known about it.'];
  const partly = coverage?.state === 'WHOLE_FILE' || coverage?.state === 'WHOLE_REVISION' ? [] : [PART];
  return [BYTES[bytes], ISSUER[trust.state], CANCELLED[revocation.state], LATER[changes.state], ...partly];
}

/** Null for a file that is not a PDF. */
export function signatureFacts(check: SignatureCheck | null, clean: (text: string) => string): SignatureFacts | null {
  if (!check) return null;
  const facts = (state: SignatureFacts['state'], says: string[], signatures: SignatureFacts['signatures'] = []): SignatureFacts =>
    ({ state, says, signatures, doesNotSay: SIGNATURE_LIMITS });
  const { report } = check;
  if (check.state !== 'CHECKED' && !report) return facts(check.state, ['The signatures of the original were not checked. It is not known whether it is signed.']);
  if (!report) return facts('ERROR', ['The outcome of the signature check could not be read.']);
  const loose = report.looseSignatureData ? ['The original holds signature data that no signature leads to. A signature may have been removed.'] : [];
  if (report.signatures.length === 0) return facts('UNSIGNED', loose.length ? loose : ['The original has no digital signature.']);
  return facts(check.state, loose, report.signatures.map((signature) => ({
    nameInCertificate: signature.signer?.name ? clean(signature.signer.name) : null, says: signatureWords(signature),
  })));
}
