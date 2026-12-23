import { describe, it, expect, mock, beforeEach } from 'bun:test';

let entities: { text: string; normalized: string; label: string }[] = [];
let chunks: { recognizedFields: unknown; evidenceFile?: { sourceType: string | null; suggestedSourceType: string | null } }[] = [];
let roles: ReadonlyMap<string, string> = new Map();
let confidence: ReadonlyMap<string, number> = new Map();
// One entry for each time records are asked for: a name on both sides of a case is asked for twice.
type Reading = { wording: string; label: string; page?: number | null };
let calls: { names: string[]; roles: Map<string, string>; readings?: Map<string, Reading[]> }[] = [];

mock.module('../../lib/db.js', () => ({
  default: {
    extractedEntity: { findMany: async () => entities },
    caseNarrativeEmbedding: { findMany: async () => chunks },
  },
}));
mock.module('../../services/entity-resolution.service.js', () => ({
  resolveExtractedPersons: async (_names: string[], _caseId: string, _fileId: string, given: Map<string, string>, sure: Map<string, number>, readings?: Map<string, Reading[]>) => {
    calls.push({ names: _names, roles: given, readings });
    roles = given;
    confidence = sure;
    return [{ id: 'person-1' }];
  },
}));
const ownersLinkedFor: string[] = [];
mock.module('../../entity-resolution/known-owners.service.js', () => ({
  linkKnownOwners: async (caseId: string) => void ownersLinkedFor.push(caseId),
}));
// How many cases had their owners linked by the time matches were looked for.
const matched: { caseId: string; personIds: string[]; afterOwners: number }[] = [];
mock.module('../../entity-resolution/suggest-matches.service.js', () => ({
  suggestMatches: async (caseId: string, personIds: string[]) =>
    void matched.push({ caseId, personIds, afterOwners: ownersLinkedFor.length }),
}));
mock.module('../../graph/request-projection.js', () => ({ requestGraphProjection: async () => undefined }));

const { linkEntitiesStep } = await import('./link-entities.step.js');
const person = (name: string, label: string) => ({ text: name, normalized: name, label });
const run = () => linkEntitiesStep({ evidenceFileId: 'file-1', caseId: 'case-1' });

describe('roles given to people read from a file', () => {
  beforeEach(() => {
    chunks = [{ recognizedFields: {} }];
  });

  it('does not make anyone a suspect on a guess from the wording', async () => {
    entities = [person('Deepak Verma', 'accused'), person('Kavita Rao', 'complainant')];
    await run();

    expect(roles.get('Deepak Verma')).toBe('ASSOCIATE');
    expect(roles.get('Kavita Rao')).toBe('WITNESS');
  });

  it('makes nobody out of a word that only stands for a person', async () => {
    const words = ['I', 'you', 'He', 'we', 'someone', 'User', 'customer', 'hey', 'dad', 'son', 'a', 't'];
    entities = [...words.map((word) => person(word, 'person')), person('Ida', 'person'), person('He Lin', 'person'), person('Dadu', 'person')];
    await run();

    expect([...roles.keys()]).toEqual(['Ida', 'He Lin', 'Dadu']);
  });

  it('records a suspect where the file names them as accused', async () => {
    entities = [person('Imran Sheikh', 'person'), person('Deepak Verma', 'accused')];
    chunks = [{ recognizedFields: { accusedParticulars: { value: 'Imran Sheikh, son of not known' } } }];
    await run();

    expect(roles.get('Imran Sheikh')).toBe('SUSPECT');
    expect(roles.get('Deepak Verma')).toBe('ASSOCIATE');
  });

  it('records the complainant a form names as a witness, not as an associate', async () => {
    entities = [];
    const parties = ['Asha Devi', 'Mohan Lal'].map((name) => ({ name, phones: [], accounts: [], vehicles: [] }));
    chunks = [{ recognizedFields: { parties, informant: { value: 'Asha Devi' }, accusedParticulars: { value: 'Mohan Lal' } } }];
    await run();

    expect(Object.fromEntries(roles)).toEqual({ 'Asha Devi': 'WITNESS', 'Mohan Lal': 'SUSPECT' });

    // The same when the extractor saw the name in the account too.
    entities = [person('Asha Devi', 'person'), person('Mahesh Kumar', 'person')];
    chunks = [{ recognizedFields: { parties, informant: { value: 'Asha Devi, wife of Mahesh Kumar' }, accusedParticulars: { value: 'Mohan Lal' } } }];
    await run();
    expect(Object.fromEntries(roles)).toEqual({ 'Asha Devi': 'WITNESS', 'Mahesh Kumar': 'ASSOCIATE', 'Mohan Lal': 'SUSPECT' });
  });

  it('is surer of a name in a labelled field than of one spotted in the text', async () => {
    entities = [person('ravi kumar', 'person'), person('Suresh Patil', 'person')];
    const parties = [{ name: 'Ravi Kumar', phones: [], accounts: [], vehicles: [] }];
    chunks = [{ recognizedFields: { parties } }];
    await run();
    expect([confidence.get('ravi kumar'), confidence.get('Suresh Patil')]).toEqual([0.8, 0.5]);

    chunks = [{ recognizedFields: { parties }, evidenceFile: { sourceType: null, suggestedSourceType: 'SOCIAL_MEDIA' } }];
    await run();
    expect(confidence.get('ravi kumar')).toBe(0.4);
  });

  it('takes a person from a name field the extractor missed, and then links what they own', async () => {
    entities = [];
    chunks = [{ recognizedFields: { parties: [{ name: 'Ravi Kumar', phones: ['+919876543210'], accounts: [], vehicles: [] }] } }];
    await run();

    expect(roles.get('Ravi Kumar')).toBe('ASSOCIATE');
    expect(ownersLinkedFor.at(-1)).toBe('case-1');
    // Only then can a shared number count towards a match.
    expect(matched.at(-1)).toEqual({ caseId: 'case-1', personIds: ['person-1'], afterOwners: ownersLinkedFor.length });
  });
});

describe('the wording of each part is kept apart', () => {
  const given = () => calls.flatMap((call) => call.names.map((name) => `${name}:${call.roles.get(name)}`)).sort();
  const informant = (value: string, accused: string) => [
    { recognizedFields: { informant: { value }, accusedParticulars: { value: accused } } },
  ];
  beforeEach(() => {
    calls = [];
  });

  it('does not take a complainant for the accused because the accused field mentions them', async () => {
    entities = [person('Sunil Verma', 'complainant')];
    chunks = informant('Sunil Verma', 'Unknown person who telephoned Sunil Verma');
    await run();
    expect(given()).toEqual(['Sunil Verma:WITNESS']);
  });

  it('does not take a relative or a shorter name for the accused', async () => {
    entities = [person('Ram Lal', 'witness'), person('Imran', 'person')];
    chunks = informant('Asha Devi', 'Imran Sheikh son of Ram Lal');
    await run();
    expect(given()).toEqual(['Imran:ASSOCIATE', 'Ram Lal:WITNESS']);
  });

  it('takes the accused by the name in front of an alias or a father, in Hindi too, and never the father', async () => {
    entities = [person('Ramesh Kumar', 'person'), person('रमेश कुमार', 'person'), person('रामलाल', 'person')];
    chunks = informant('Asha Devi', '1. Ramesh Kumar @ Ramu 2. रमेश कुमार पुत्र रामलाल');
    await run();
    expect(given()).toEqual(['Ramesh Kumar:SUSPECT', 'रमेश कुमार:SUSPECT', 'रामलाल:ASSOCIATE']);
  });

  it('makes no record of "Unknown"', async () => {
    entities = [person('Unknown', 'person'), person('अज्ञात', 'accused'), person('Asha Devi', 'complainant')];
    chunks = informant('Asha Devi', '(1) Unknown');
    await run();
    expect(given()).toEqual(['Asha Devi:WITNESS']);
  });

  it('keeps two records when one name is both the complainant and the accused', async () => {
    entities = [person('Mohan Lal', 'complainant'), person('Mohan Lal', 'accused')];
    chunks = informant('Mohan Lal', '1. Mohan Lal, s/o not known');
    await run();
    expect(given()).toEqual(['Mohan Lal:SUSPECT', 'Mohan Lal:WITNESS']);
    const labels = calls.map((call) => call.readings!.get('Mohan Lal')!.map((reading) => reading.label).sort());
    expect(labels).toEqual([['complainant'], ['accused', 'accused field']]);
  });

  it('keeps each mention with its wording, its part and the page it was read on', async () => {
    entities = [{ text: 'Shri Ravi Kumar', normalized: 'Ravi Kumar', label: 'witness', chunkId: 'c2' } as never];
    chunks = [{ id: 'c2', page: 3, recognizedFields: {} } as never];
    await run();
    expect(calls[0]!.readings!.get('Ravi Kumar')).toEqual([{ wording: 'Shri Ravi Kumar', label: 'witness', page: 3 }]);
  });
});
