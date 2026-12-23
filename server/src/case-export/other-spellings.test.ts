/** A protected person in spellings that are not on record, in the copies that leave the case. All data is invented. */
import { describe, expect, it, mock } from 'bun:test';

mock.module('../lib/db.js', () => ({
  default: {
    personCase: {
      findMany: async () => [{
        id: 'l1', personId: 'p1', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE',
        person: { fullName: 'Kalindi Vasava', aliases: ['Maniben'], isMinor: false, caseLinks: [] },
      }],
    },
    personNameReading: { findMany: async () => [] },
    ownership: { findMany: async () => [] },
  },
}));
const { loadProtection } = await import('../sensitive/protected-text.js');
const { cleaner, UNCLEAR_TEXT } = await import('./clean-text.js');
const { copyName, redactedCopy } = await import('./redacted-copy.js');

const LABEL = '[Protected person 1]';
const words = (text: string) => text.split(' ').map((word, index) => ({ text: word, x0: 40 + index * 60, top: 40, x1: 90 + index * 60, bottom: 50 }));
const page = (number: number, text: string) => ({ page: number, words: words(text), textCheck: { values: [] } });
const pdf = async (...texts: string[]) => redactedCopy(
  { type: 'application/pdf', sizeBytes: 10, pageCount: texts.length, pages: texts.map((text, index) => page(index + 1, text)) }, Buffer.alloc(0), await loadProtection('case-1'));
const plain = async (type: string, text: string) => redactedCopy({ type, sizeBytes: 10, pageCount: null, pages: [] }, Buffer.from(text), await loadProtection('case-1'));

describe('a protected name in another spelling', () => {
  it.each(['Kalindee Wasawa', 'KALINDEE WASAWA', 'Kaalindi Vasawa', 'Wasawa Kalindee', 'कालिंदी वसावा', 'कालिन्दी वसावा', 'કાલિંદી વસાવા', 'Maneeben'])('is masked on a page: %s', async (name) => {
    const result = await pdf(`Statement of ${name} aged 19`);
    expect(result).toMatchObject({ copy: { pages: [1], pagesLeftOut: [] } });
    const { text } = (result as { copy: { text: string } }).copy;
    expect(text).toContain(`Statement of ${LABEL} aged 19`);
    for (const word of name.split(' ')) expect(text).not.toContain(word);
  });

  it.each([
    ['a word that only comes near it', 'Kalandi was at home'],
    ['letters in the wrong order', 'Kalidni was at home'],
    ['a mail address', 'mail to kalindeewasawa@example.test'],
    ['the name without its ending', 'Mani was at home'],
    ['a name with an ending', 'Kalindeeben was at home'],
    ['letters one by one', 'K a l i n d e e was at home'],
  ])('leaves the page out for %s, and keeps the others', async (_what, text) => {
    const result = await pdf(text, 'Ramesh Kumar signed the memo');
    expect(result).toMatchObject({ copy: { pages: [2], pagesLeftOut: [{ page: 1, code: 'MAYBE_NAMED' }] } });
    expect((result as { copy: { text: string } }).copy.text).not.toContain(text);
  });

  it('leaves out one value of a table, not the table', async () => {
    const result = await plain('text/csv', 'date,to,amount\n1 May,Kalindee Wasawa,500\n2 May,Kalandi V,900\n3 May,Ramesh Kumar,100\n');
    const { text } = (result as { copy: { text: string } }).copy;
    expect(text).toContain(`1 May,${LABEL},500`);
    expect(text).toContain(`2 May,${UNCLEAR_TEXT},900`);
    expect(text).toContain('3 May,Ramesh Kumar,100');
  });

  it('leaves a text file out as a whole when it is not certain', async () => {
    expect(await plain('text/plain', 'Ramesh wrote to Kalandi.')).toEqual({ leftOut: 'MAYBE_NAMED' });
    expect(await plain('application/json', '{"to":"\\u0915\\u093e\\u0932\\u093f\\u0928\\u094d\\u0926\\u0940"}')).toMatchObject({ copy: { text: expect.stringContaining(LABEL) } });
  });

  it('is not told by the name of a file', async () => {
    const protection = await loadProtection('case-1');
    expect(copyName('Statement of Kalindee Wasawa.pdf', '.txt', protection, 3)).toBe(`Statement of ${LABEL}.pdf.txt`);
    expect(copyName('Kalindee_Wasawa_2.pdf', '.txt', protection, 3)).not.toMatch(/kalin|wasa/i);
    expect(copyName('KalindeeWasawa.pdf', '.txt', protection, 3)).toBe('file 3.txt');
    expect(copyName('Kalandi.pdf', '.txt', protection, 3)).toBe('file 3.txt');
  });

  it('is not told by what an officer typed', async () => {
    const clean = cleaner(await loadProtection('case-1'));
    expect(clean('Read for Kalindee Wasawa')).toBe(`Read for ${LABEL}`);
    expect(clean('Read for Kalandi')).toBe(UNCLEAR_TEXT);
  });

  it('leaves other people and everyday words alone', async () => {
    const text = 'Many people saw Kamini Vasant and Kailash Vasani at the canal. Manish Vyas paid.';
    expect(await pdf(text)).toMatchObject({ copy: { text: expect.stringContaining(text), pagesLeftOut: [] } });
  });
});
