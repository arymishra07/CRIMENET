/** What a file is in its case: decided by fixed rules, and "nobody looked" is never "no FIR". */
import { describe, expect, it } from 'bun:test';
import type { EvidenceSourceType, FirStanding } from '../generated/prisma/client.js';
import { firLabelOf, kindOf, whatFileIs, type JudgedFile } from './what-file-is.js';

const PDF = 'application/pdf';
const file = (detectedMimeType: string, sourceType: EvidenceSourceType | null, firStanding: FirStanding | null, processingStatus = 'COMPLETED'): JudgedFile =>
  ({ detectedMimeType, sourceType, firStanding, processingStatus });
const short = (...args: Parameters<typeof file>) => {
  const { kind, checked, mayProve, question } = whatFileIs(file(...args));
  return [kind, checked, mayProve, question];
};

describe('what a file is', () => {
  it('is an FIR when it was given as one, whatever was found in it', () => {
    expect(short(PDF, 'FIR', null, 'UPLOADED')).toEqual(['FIR', false, false, null]);
    expect(short(PDF, 'FIR', 'FORM')).toEqual(['FIR', true, false, null]);
    expect(short(PDF, 'FIR', 'NOT_FORM')).toEqual(['FIR', true, false, 'NOT_RECOGNISED']);
    expect(short(PDF, 'FIR', 'SAID_OTHER_MATTER')).toEqual(['FIR', true, false, null]);
  });

  it('is a suspected FIR when the form was found in a file of another kind, until an officer answers', () => {
    for (const type of [null, 'BANK_STATEMENT', 'PHOTO'] as const) expect(short(PDF, type, 'FORM')).toEqual(['FIR_SUSPECTED', true, false, 'LOOKS_LIKE_FIR']);
    expect(short(PDF, null, 'SAID_NOT_FIR')).toEqual(['EVIDENCE', true, true, null]);
  });

  it('is no proof as a document while its text is not read, could not be read, or is not there', () => {
    expect(short(PDF, 'BANK_STATEMENT', null, 'EXTRACTING')).toEqual(['EVIDENCE', false, false, null]);
    expect(short(PDF, null, null, 'FAILED')).toEqual(['EVIDENCE', false, false, 'NOT_CHECKED']);
    expect(short(PDF, null, 'NO_TEXT')).toEqual(['EVIDENCE', false, false, 'NOT_CHECKED']);
    // It was looked through, but an officer has to say what it is: a typed complaint is not the printed form.
    expect(short(PDF, null, 'NOT_FORM')).toEqual(['EVIDENCE', true, false, 'NOT_ASKED']);
  });

  it('is asked about as a paper: every PDF and Word file, and a picture that was given as one', () => {
    for (const mime of [PDF, 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']) {
      for (const type of [null, 'BANK_STATEMENT', 'PHOTO'] as const) expect(short(mime, type, 'NOT_FORM')).toEqual(['EVIDENCE', true, false, 'NOT_ASKED']);
    }
    for (const type of ['BANK_STATEMENT', 'CDR', 'CRIMINAL_DB'] as const) expect(short('image/png', type, 'NOT_FORM')).toEqual(['EVIDENCE', true, false, 'NOT_ASKED']);
    for (const type of [null, 'PHOTO', 'SURVEILLANCE', 'SOCIAL_MEDIA'] as const) expect(short('image/png', type, 'NOT_FORM')).toEqual(['EVIDENCE', true, true, null]);
    for (const mime of ['text/plain', 'application/json']) expect(short(mime, null, 'NOT_FORM')).toEqual(['EVIDENCE', true, true, null]);
  });

  it('is evidence on the word of an officer only after the reader has had its turn', () => {
    for (const mime of [PDF, 'image/jpeg']) {
      expect(short(mime, null, 'SAID_NOT_FIR', 'PROCESSING')).toEqual(['EVIDENCE', false, false, null]);
      for (const ended of ['COMPLETED', 'NEEDS_REVIEW', 'FAILED']) expect(short(mime, null, 'SAID_NOT_FIR', ended)).toEqual(['EVIDENCE', true, true, null]);
    }
    expect(short('image/jpeg', 'PHOTO', 'SAID_NOT_FIR', 'PROCESSING')).toEqual(['EVIDENCE', true, true, null]);
  });

  it('keeps photographs in use, and holds a picture of a page until its text was found', () => {
    expect(short('image/jpeg', 'PHOTO', null, 'UPLOADED')).toEqual(['EVIDENCE', false, true, null]);
    expect(short('image/jpeg', null, null, 'UPLOADED')).toEqual(['EVIDENCE', false, false, null]);
    expect(short('image/jpeg', null, 'NO_TEXT')).toEqual(['EVIDENCE', false, true, null]);
    expect(short('image/jpeg', 'BANK_STATEMENT', 'NO_TEXT')).toEqual(['EVIDENCE', false, false, 'NOT_CHECKED']);
    expect(short('image/jpeg', 'PHOTO', 'FORM')).toEqual(['FIR_SUSPECTED', true, false, 'LOOKS_LIKE_FIR']);
  });

  it('never holds a table or a recording', () => {
    for (const type of ['text/csv', 'video/mp4']) expect(short(type, null, null, 'UPLOADED')).toEqual(['EVIDENCE', false, true, null]);
  });

  it('says "not checked" and never "not an FIR" where nobody looked', () => {
    for (const [mime, standing] of [[PDF, null], [PDF, 'NO_TEXT'], ['image/jpeg', 'NO_TEXT']] as const) {
      const { note } = whatFileIs(file(mime, null, standing));
      expect(note).toMatch(/not (be )?checked/);
      expect(note).not.toMatch(/is not an FIR|is no FIR/i);
    }
  });

  it('gives each FIR its name, and evidence none', () => {
    expect(firLabelOf({ sourceType: 'FIR', firStanding: null })).toBe('FIR (what the complaint says)');
    expect(firLabelOf({ sourceType: 'FIR', firStanding: 'SAID_OTHER_MATTER' })).toBe('FIR of another matter (what that complaint says)');
    expect(firLabelOf({ sourceType: null, firStanding: 'FORM' })).toBe('Looks like an FIR (no officer has decided yet)');
    expect(firLabelOf({ sourceType: 'CDR', firStanding: null })).toBeNull();
    expect(kindOf({})).toBe('EVIDENCE');
  });
});
