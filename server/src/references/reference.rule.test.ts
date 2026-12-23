/** The rule for authorised references, against real answers of the signature check about an invented TEST certificate. */
import { describe, expect, it } from 'bun:test';
import reports from '../../test/fixtures/references/signature-reports.json';
import { signatureReport, type SignatureReport } from '../evidence/signature-report.js';
import { compareField, plainValue, standingOf } from './reference.rule.js';

const report = (name: keyof typeof reports): SignatureReport => signatureReport.parse(reports[name]);
const found = (value: string) => ({ value, found: true });
const standing = (name: keyof typeof reports) => standingOf(report(name), true);
/** The certificate names T0000001. */
const compare = (value: string, name: keyof typeof reports | null = 'confirmed', testAllowed = true) =>
  compareField(found(value), found('T0000001'), standingOf(name && report(name), testAllowed));

describe('whether a reference is confirmed', () => {
  it('needs intact bytes, an approved issuer and a certificate that is known not to be cancelled', () => {
    expect(standing('confirmed')).toMatchObject({ state: 'CONFIRMED', reasons: [], test: true, signer: { name: 'TEST MEA-STYLE SIGNER - NOT REAL' } });
    expect(standing('unsigned')).toEqual({ state: 'NOT_SIGNED', reasons: ['NOT_SIGNED'], test: false, signer: null });
    const reasons = (['noTrustData', 'unknownIssuer', 'noCancellationList', 'cancelled', 'changed'] as const).map((name) => [standing(name).state, ...standing(name).reasons]);
    expect(reasons).toEqual([
      ['NOT_CONFIRMED', 'NO_TRUST_DATA'], ['NOT_CONFIRMED', 'ISSUER_UNKNOWN'], ['NOT_CONFIRMED', 'CANCELLATION_UNKNOWN'],
      ['NOT_CONFIRMED', 'CANCELLED'], ['NOT_CONFIRMED', 'CHANGED'],
    ]);
  });

  it('is not known when the check did not work, which is not the same as unsigned', () => {
    expect(standingOf(null, true)).toEqual({ state: 'NOT_CONFIRMED', reasons: ['NOT_CHECKED'], test: false, signer: null });
  });

  it('never takes a test certificate on a production server', () => {
    expect(standingOf(report('confirmed'), false)).toMatchObject({ state: 'NOT_CONFIRMED', reasons: ['TEST_ISSUER'] });
  });

  it('takes every signature into account, and signature data that nothing leads to', () => {
    const [good] = report('confirmed').signatures;
    const [bad] = report('unknownIssuer').signatures;
    expect(standingOf({ ...report('confirmed'), signatures: [good!, bad!] }, true).reasons).toEqual(['ISSUER_UNKNOWN']);
    expect(standingOf({ ...report('confirmed'), signatures: [{ ...good!, problem: 'UNREADABLE' }] }, true).reasons).toEqual(['SIGNATURE_UNCLEAR']);
    expect(standingOf({ ...report('confirmed'), looseSignatureData: true }, true).reasons).toEqual(['SIGNATURE_UNCLEAR']);
    expect(standingOf({ ...report('unsigned'), looseSignatureData: true }, true).state).toBe('NOT_CONFIRMED');
    expect(standingOf({ ...report('confirmed'), signatures: [{ ...good!, kind: 'TIMESTAMP' }] }, true).state).toBe('NOT_SIGNED');
  });
});

describe('one field beside the reference', () => {
  it('matches or differs only when the reference is confirmed, and says when that was a test', () => {
    expect(compare('t0000001')).toMatchObject({ state: 'MATCHES', outcome: 'SUPPORTED', reasons: [], says: expect.stringContaining('TEST') });
    expect(compare('T0000002')).toMatchObject({ state: 'DIFFERS', outcome: 'CONTRADICTED' });
    expect(compareField(found('T0000001'), found('T0000001'), { state: 'CONFIRMED', reasons: [], test: false, signer: null }).says).toBe('Matches the verified reference.');
  });

  it('is never a pass or a contradiction when the issuer or the list cannot be reached', () => {
    for (const name of [null, 'noTrustData', 'unknownIssuer', 'noCancellationList', 'cancelled', 'changed'] as const) {
      expect([compare('T0000001', name).outcome, compare('T0000002', name).outcome]).toEqual(['INCONCLUSIVE', 'INCONCLUSIVE']);
      expect(compare('T0000001', name).says).toContain('not verified');
    }
    expect(compare('T0000001', 'confirmed', false).outcome).toBe('INCONCLUSIVE');
    expect(compare('T0000001', 'unsigned')).toMatchObject({ outcome: 'UNVERIFIED', reasons: ['NOT_SIGNED'] });
  });

  it('is "not covered" when the reference does not name it, however good the reference is', () => {
    expect(compareField(found('12 Invented Road'), null, standing('confirmed'))).toEqual({
      state: 'NOT_COVERED', outcome: 'UNVERIFIED', says: 'Not covered by the reference. It says nothing about this field.', reasons: [],
    });
  });

  it('is not settled by a value that an officer typed and nobody finds in the file', () => {
    const ok = standing('confirmed');
    expect(compareField(found('T0000001'), { value: 'T0000001', found: false }, ok)).toMatchObject({ outcome: 'INCONCLUSIVE', reasons: ['NOT_IN_REFERENCE'] });
    expect(compareField({ value: 'T0000001', found: false }, found('T0000001'), ok)).toMatchObject({ outcome: 'INCONCLUSIVE', reasons: ['NOT_IN_FILE'] });
  });
});

describe('when two values are the same', () => {
  it('overlooks spaces, letter case, Hindi digits and the separators of a date', () => {
    expect(plainValue(' Invented   HOLDER ')).toBe(plainValue('invented holder'));
    expect(plainValue('०५/०१/२०२६')).toBe(plainValue('5-1-2026'));
  });
  it('does not overlook any other sign', () => {
    for (const [a, b] of [['12-34', '1234'], ['1.234', '1,234'], ['-500', '500'], ['05/01/2026', '01/05/2026'], ['O0000001', 'T0000001']] as const) {
      expect(plainValue(a)).not.toBe(plainValue(b));
    }
  });
});
