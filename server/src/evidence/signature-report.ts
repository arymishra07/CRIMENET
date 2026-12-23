/**
 * What the document service answers about the signatures in one PDF. Each question has its own answer.
 * There is no field that adds them up: intact bytes and a known issuer do not make the contents true.
 */
import { z } from 'zod';

const text = z.string().nullable();

export const pdfSignature = z.object({
  field: text,
  kind: z.enum(['SIGNATURE', 'TIMESTAMP']),
  /** Set when this signature could not be checked; the answers below are then unknown. */
  problem: z.enum(['UNSUPPORTED', 'UNREADABLE']).nullable(),
  coverage: z
    .object({
      state: z.enum(['WHOLE_FILE', 'WHOLE_REVISION', 'PART_OF_FILE', 'UNCLEAR']),
      signedBytes: z.number(),
      bytesAfter: z.number(),
      laterUpdates: z.number(),
    })
    .nullable(),
  bytes: z.enum(['INTACT', 'CHANGED', 'INVALID', 'WEAK_METHOD', 'NOT_CHECKED']),
  trust: z.object({
    state: z.enum(['TRUSTED', 'NO_TRUST_DATA', 'UNKNOWN_ISSUER', 'EXPIRED', 'NOT_FOR_SIGNING', 'WEAK_METHOD', 'CHAIN_BROKEN', 'NOT_CHECKED']),
    anchor: text,
  }),
  revocation: z.object({
    state: z.enum(['NOT_REVOKED', 'REVOKED', 'REVOKED_LATER', 'NO_INFORMATION', 'NOT_USABLE', 'NOT_CHECKED']),
    revokedAt: text,
  }),
  changes: z.object({
    state: z.enum(['NONE', 'PERMITTED', 'NOT_PERMITTED', 'NOT_DETERMINED']),
    kind: z.enum(['CHECKING_DATA', 'FORM_OR_SIGNATURE']).nullable(),
  }),
  /** `claimed` is what the signer's computer said. It has no offset when the file gave none. */
  time: z.object({ claimed: text, timestamp: z.enum(['NONE', 'TRUSTED', 'NOT_TRUSTED', 'BROKEN']), timestampAt: text }).nullable(),
  signer: z
    .object({
      name: text,
      organisation: text,
      issuer: text,
      serial: z.string(),
      certificateSha256: z.string(),
      validFrom: z.string(),
      validTo: z.string(),
      authority: z.literal('NOT_ESTABLISHED'),
    })
    .nullable(),
});

export const signatureReport = z.object({
  tool: z.string(),
  toolVersion: z.string(),
  /** Fingerprint of the bytes that were looked at. */
  sha256: z.string(),
  /** The approved certificates at the time of the check. A later import can change the answer about trust. */
  trustData: z.object({ certificates: z.number(), revocationLists: z.number(), sha256: text }),
  looseSignatureData: z.boolean(),
  signatures: z.array(pdfSignature),
});
export type SignatureReport = z.infer<typeof signatureReport>;

export const signatureCheck = z.object({
  state: z.enum(['CHECKED', 'ERROR', 'RUNNING', 'NOT_CHECKED']),
  checkedAt: z.string().nullable(),
  error: text,
  report: signatureReport.nullable(),
});
export type SignatureCheck = z.infer<typeof signatureCheck>;
