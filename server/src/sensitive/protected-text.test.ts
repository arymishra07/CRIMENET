import { describe, expect, it, mock } from 'bun:test';

let protectedCase = true;
mock.module('../lib/db.js', () => ({
  default: {
    personCase: {
      findMany: async () => [
        {
          id: 'l1', personId: 'p1', role: 'VICTIM', sensitivity: protectedCase ? 'VICTIM_SEXUAL_OFFENCE' : 'NONE',
          person: { fullName: 'Kumari Sunita Deshmukh', aliases: ['सुनीता', 'Sonu'], isMinor: false, caseLinks: [] },
        },
        { id: 'l2', personId: 'p2', role: 'SUSPECT', sensitivity: 'NONE', person: { fullName: 'Ramesh Kumar', aliases: [], isMinor: false, caseLinks: [] } },
      ],
    },
    personNameReading: { findMany: async () => [{ personId: 'p1', wording: 'सुनिता देशमुख' }] },
    ownership: {
      findMany: async () => [{ phone: { number: '+919812345678' }, bankAccount: { accountNumber: '50100234567' }, vehicle: { plateNumber: 'MH12AB1234' } }],
    },
  },
}));

const { loadProtection, maskForCase } = await import('./protected-text.js');

describe('protected identities in text', () => {
  const answer = 'Sunita Deshmukh (SUNITA, alias Sonu, सुनीता) used 98123 45678, account 50100234567 and MH 12 AB 1234. Ramesh Kumar called her. [C1]';

  it('takes out the names, aliases and numbers of a protected person, wherever they are nested', async () => {
    protectedCase = true;
    const at = new Date();
    const out = await maskForCase('case-1', { results: [{ answer, at }], sources: [{ text: 'Statement of Deshmukh' }] });
    const text = JSON.stringify(out);
    for (const secret of ['Sunita', 'SUNITA', 'Deshmukh', 'Sonu', 'सुनीता', '45678', '50100234567', '1234']) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain('[Protected person 1]');
    expect(text).toContain('Ramesh Kumar called her. [C1]');
    expect(out.results[0]!.at).toBe(at);
  });

  it('knows the name as a file wrote it', async () => {
    protectedCase = true;
    expect(await maskForCase('case-1', 'सुनिता देशमुख ने बताया, देशमुख के घर')).toBe('[Protected person 1] ने बताया, [Protected person 1] के घर');
  });

  it('tells when the rules changed', async () => {
    protectedCase = true;
    const before = await loadProtection('case-1');
    expect((await loadProtection('case-1')).rulesHash).toBe(before.rulesHash);
    protectedCase = false;
    expect((await loadProtection('case-1')).rulesHash).not.toBe(before.rulesHash);
  });

  it('leaves words that only contain a name, and titles, alone', async () => {
    protectedCase = true;
    const other = 'Kumari is a title; Sonuram and Deshmukhwadi are not her.';
    expect(await maskForCase('case-1', other)).toBe(other);
  });

  it('changes nothing on a case with no protected person', async () => {
    protectedCase = false;
    expect(await maskForCase('case-1', answer)).toBe(answer);
  });
});
