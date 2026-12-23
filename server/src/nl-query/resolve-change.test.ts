import { describe, it, expect, mock, beforeEach } from 'bun:test';

const people = [
  { id: 'p1', fullName: 'Imran Sheikh', aliases: [], isMinor: false },
  { id: 'p2', fullName: 'Deepak Verma', aliases: ['Deepu'], isMinor: false },
  { id: 'p3', fullName: 'Deepak Rao', aliases: [], isMinor: false },
  { id: 'p4', fullName: 'Chotu', aliases: [], isMinor: true },
];
let knownLink: { id: string } | null = null;
const personQueries: any[] = [];

mock.module('../lib/db.js', () => ({
  default: {
    person: { findMany: async (args: any) => (personQueries.push(args), people) },
    familyOrAssociate: { findFirst: async () => knownLink },
    ownership: { findFirst: async () => knownLink },
  },
}));
mock.module('./case-assets.js', () => ({
  plain: (value: string) => value.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase(),
  caseAssets: async () => [{ id: 'ph1', type: 'Phone', label: '+919800012345' }],
}));

const { resolveChange } = await import('./resolve-change.js');
const ask = (kind: 'associate' | 'family' | 'owns', person: string, other: string) =>
  resolveChange('case-1', `${person} ${other}`, { kind, person, other });

describe('turning a request into records of the case', () => {
  beforeEach(() => {
    knownLink = null;
  });

  it('finds both people inside the case by name or alias', async () => {
    expect(await ask('associate', 'imran sheikh', 'Deepu')).toMatchObject({
      proposal: { type: 'LinkPersonToPerson', personAId: 'p1', personBId: 'p2', relationshipType: 'ASSOCIATED_WITH' },
    });
    expect(personQueries[0].where).toEqual({ caseLinks: { some: { caseId: 'case-1' } } });
  });

  it('records relatives as family, not as associates', async () => {
    expect(await ask('family', 'Imran Sheikh', 'Deepu')).toMatchObject({ proposal: { personAId: 'p1', personBId: 'p2', relationshipType: 'FAMILY' } });
    expect(await ask('family', 'Imran Sheikh', 'Chotu')).toHaveProperty('problem', expect.stringContaining('minor'));
  });

  it('asks which person is meant when a name fits two', async () => {
    const result = await ask('associate', 'Imran Sheikh', 'Deepak');
    expect(result).toHaveProperty('problem', expect.stringContaining('Deepak Verma, Deepak Rao'));
  });

  it('proposes nothing for a name that is not on the case', async () => {
    expect(await ask('associate', 'Imran Sheikh', 'Ravi')).toHaveProperty('problem', expect.stringContaining('no person matching "Ravi"'));
  });

  it('will not record a minor as an associate, or repeat a link', async () => {
    expect(await ask('associate', 'Imran Sheikh', 'Chotu')).toHaveProperty('problem', expect.stringContaining('minor'));
    knownLink = { id: 'x' };
    expect(await ask('associate', 'Imran Sheikh', 'Deepu')).toHaveProperty('problem', expect.stringContaining('already'));
  });

  it('matches a number written without its country code, and only one on the case', async () => {
    expect(await ask('owns', 'Imran Sheikh', '98000 12345')).toMatchObject({ proposal: { assetId: 'ph1', assetType: 'Phone' } });
    expect(await ask('owns', 'Imran Sheikh', '9999999999')).toHaveProperty('problem', expect.stringContaining('appears'));
  });

  it('says how to ask when no names were read from the request', async () => {
    expect(await resolveChange('case-1', 'link them', null)).toHaveProperty('problem', expect.stringContaining('who should be linked'));
  });
});
