import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SignatureFacts } from '@/features/evidence/components/detail/signature-facts';
import type { SignatureCheck } from '@/features/evidence/api/file';

type Report = NonNullable<SignatureCheck['report']>;
type Signature = Report['signatures'][number];

const signature: Signature = {
  field: 'Signature1',
  kind: 'SIGNATURE',
  problem: null,
  coverage: { state: 'WHOLE_FILE', signedBytes: 120000, bytesAfter: 0, laterUpdates: 0 },
  bytes: 'INTACT',
  trust: { state: 'NO_TRUST_DATA', anchor: null },
  revocation: { state: 'NOT_CHECKED', revokedAt: null },
  changes: { state: 'NONE', kind: null },
  time: { claimed: '2026-12-01T04:30:00+00:00', timestamp: 'NONE', timestampAt: null },
  signer: {
    name: 'TEST SIGNER - NOT REAL', organisation: 'Test Office', issuer: 'TEST ISSUER - NOT REAL', serial: '1f',
    certificateSha256: 'ab'.repeat(32), validFrom: '2025-01-01T00:00:00+00:00', validTo: '2027-01-01T00:00:00+00:00', authority: 'NOT_ESTABLISHED',
  },
};

function show(signatures: Signature[], over: Partial<SignatureCheck> = {}, loose = false) {
  const report: Report = {
    tool: 'pyHanko', toolVersion: '0.38.2', sha256: 'cd'.repeat(32), looseSignatureData: loose, signatures,
    trustData: { certificates: 0, revocationLists: 0, sha256: null },
  };
  render(<SignatureFacts check={{ state: 'CHECKED', checkedAt: '2026-12-22T04:30:00Z', error: null, report, ...over }} />);
}
/** What stands beside a question. */
const beside = (question: string) => screen.getByText(question).nextElementSibling?.textContent ?? '';
afterEach(cleanup);

describe('Signatures in a PDF', () => {
  it('answers each question by itself and never calls the file real', () => {
    show([signature]);
    expect(beside('Name in the certificate')).toContain('TEST SIGNER - NOT REAL, Test Office');
    expect(beside('Allowed to sign?')).toBe('Not known. Software cannot tell whether this person was allowed to sign.');
    expect(beside('What it covers')).toBe('The whole file.');
    expect(beside('Signed part')).toBe('Unchanged since it was signed.');
    expect(beside('Later changes')).toBe('None. Nothing was added after signing.');
    expect(beside('Issuer')).toBe('Not trusted: this server has no list of approved issuers.');
    expect(beside('Cancelled certificate?')).toContain('Not checked');
    expect(beside('When')).toBe('1 Dec 2026, 10:00 am, by the clock of the signer\u2019s computer. No timestamp backs this.');
    expect(screen.getByText(/pyHanko 0.38.2/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/genuine|authentic|verified|\bvalid\b/i);
  });

  it('shows changed text and later changes that were not allowed as warnings', () => {
    show([{ ...signature, bytes: 'CHANGED', changes: { state: 'NOT_PERMITTED', kind: null }, coverage: { state: 'WHOLE_REVISION', signedBytes: 900, bytesAfter: 2048, laterUpdates: 1 } }]);
    expect(screen.getByText('CHANGED since it was signed.')).toHaveClass('text-destructive');
    expect(screen.getByText(/The file was changed after signing in a way/)).toHaveClass('text-destructive');
    expect(beside('What it covers')).toBe('The file as it was when signed. 2,048 bytes were added later.');
  });

  it('keeps an allowed later change apart from none', () => {
    show([{ ...signature, changes: { state: 'PERMITTED', kind: 'FORM_OR_SIGNATURE' } }]);
    expect(beside('Later changes')).toBe('Allowed ones only: a form field was filled in or another signature was added.');
  });

  it('gives a time without a zone as it was written', () => {
    show([{ ...signature, time: { claimed: '2026-12-01T10:00:00', timestamp: 'TRUSTED', timestampAt: '2026-12-01T04:31:00+00:00' } }]);
    expect(beside('When')).toBe('2026-12-01 10:00:00 (no time zone given), by the clock of the signer\u2019s computer. An approved timestamp service saw the signature on 1 Dec 2026, 10:01 am.');
  });

  it('keeps a certificate cancelled before signing apart from one cancelled later', () => {
    show([{ ...signature, revocation: { state: 'REVOKED', revokedAt: '2026-11-01T04:30:00+00:00' } }]);
    expect(beside('Cancelled certificate?')).toBe('YES, the issuer cancelled it on 1 Nov 2026, 10:00 am.');
    cleanup();
    show([{ ...signature, revocation: { state: 'REVOKED_LATER', revokedAt: '2026-12-10T04:30:00+00:00' } }]);
    expect(beside('Cancelled certificate?')).toBe('Not when it was signed. The issuer cancelled it later, on 10 Dec 2026, 10:00 am.');
  });

  it('says unsigned only for a file that was checked', () => {
    show([]);
    expect(screen.getByText('This PDF has no digital signature.')).toBeInTheDocument();
    cleanup();
    show([], {}, true);
    expect(screen.queryByText('This PDF has no digital signature.')).not.toBeInTheDocument();
    expect(screen.getByText(/signature data that no signature field leads to/)).toBeInTheDocument();
  });

  it('does not say unsigned when the check failed or never ran', () => {
    show([], { state: 'ERROR', error: 'The file is damaged', report: null });
    expect(screen.getByText('The signatures could not be checked. It is not known whether this PDF is signed.')).toHaveClass('text-destructive');
    expect(screen.getByText('The file is damaged')).toBeInTheDocument();
    cleanup();
    show([], { state: 'NOT_CHECKED', checkedAt: null, report: null });
    expect(screen.getByText(/have not been checked yet/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('no digital signature');
  });

  it('names the signature that could not be checked beside the one that was', () => {
    const unknown: Signature = { ...signature, field: 'Signature2', problem: 'UNSUPPORTED', coverage: null, bytes: 'NOT_CHECKED', time: null, signer: null };
    show([signature, unknown], { state: 'ERROR', error: '1 of 2 signatures could not be checked' });
    expect(beside('Signed part')).toBe('Unchanged since it was signed.');
    expect(screen.getByText(/of a kind this check does not know/)).toBeInTheDocument();
    expect(screen.queryByText(/It is not known whether this PDF is signed/)).not.toBeInTheDocument();
  });
});
