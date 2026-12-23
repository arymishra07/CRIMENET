/** Numbers a form lists under a person become claims on the phones, accounts and vehicles of the case. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';

type Row = Record<string, any>;
let files: Row[];
let people: Row[];
let ownerships: Row[];
let accountsInCase: Row[];
let asked: unknown;

const upsertId = (kind: string, key: string) => mock(async (args: Row) => ({ id: `${kind}:${args.create[key]}` }));
mock.module('../lib/db.js', () => ({
  default: {
    caseNarrativeEmbedding: { findMany: async () => files },
    person: { findMany: async ({ where }: Row) => ((asked = where), people.filter((p) => p.nameNormalized === where.nameNormalized)) },
    phone: { upsert: upsertId('phone', 'number') },
    vehicle: { upsert: upsertId('vehicle', 'plateNumber') },
    bankAccount: {
      upsert: upsertId('account', 'accountNumber'),
      findMany: async ({ where }: Row) => accountsInCase.filter((a) => a.accountNumber === where.accountNumber),
    },
    ownership: {
      findFirst: async ({ where }: Row) => ownerships.find((o) => Object.entries(where).every(([k, v]) => o[k] === v)) ?? null,
      create: async ({ data }: Row) => void ownerships.push(data),
    },
  },
}));

const { linkKnownOwners } = await import('./known-owners.service.js');

const party = (over: Row = {}) => ({ name: 'Mr. Ravi Kumar', phones: ['+919876543210'], accounts: [], vehicles: [], ...over });
const file = (parties: Row[], sourceType = 'FIR') => ({
  evidenceFileId: 'fir-1',
  recognizedFields: { parties },
  evidenceFile: { sourceType, suggestedSourceType: null },
});

beforeEach(() => {
  files = [file([party()])];
  people = [{ id: 'ravi', nameNormalized: 'ravi kumar', mergedIntoId: null }];
  ownerships = [];
  accountsInCase = [];
});

describe('linking known owners', () => {
  it('links the phone to the person the form lists it under, as a claim nobody has confirmed', async () => {
    expect(await linkKnownOwners('case-1')).toBe(1);
    expect(ownerships).toEqual([
      {
        personId: 'ravi', assetType: 'PHONE', phoneId: 'phone:+919876543210', sourceEvidenceId: 'fir-1',
        reliability: 'MEDIUM', confidenceScore: 0.8, confirmed: false,
      },
    ]);
  });

  it('makes no second link when it runs again, and leaves a confirmed one as it is', async () => {
    await linkKnownOwners('case-1');
    ownerships[0]!.confirmed = true;
    expect(await linkKnownOwners('case-1')).toBe(0);
    expect(ownerships).toHaveLength(1);
    expect(ownerships[0]!.confirmed).toBe(true);
  });

  it('gives a number typed into a social media profile less weight than one on a form', async () => {
    files = [file([party()], 'SOCIAL_MEDIA')];
    await linkKnownOwners('case-1');
    expect(ownerships[0]).toMatchObject({ reliability: 'LOW', confidenceScore: 0.4 });
  });

  it('never creates a person, and links nobody when two people share the name', async () => {
    people = [];
    expect(await linkKnownOwners('case-1')).toBe(0);
    people = [
      { id: 'ravi-1', nameNormalized: 'ravi kumar', mergedIntoId: null },
      { id: 'ravi-2', nameNormalized: 'ravi kumar', mergedIntoId: null },
    ];
    expect(await linkKnownOwners('case-1')).toBe(0);
  });

  it('links to the record a person was merged into', async () => {
    people = [{ id: 'ravi-old', nameNormalized: 'ravi kumar', mergedIntoId: 'ravi-kept' }];
    await linkKnownOwners('case-1');
    expect(ownerships[0]!.personId).toBe('ravi-kept');
  });

  it('links an account by its number and IFSC, and a vehicle by its plate', async () => {
    files = [file([party({ phones: [], accounts: [{ accountNumber: '123456789012', ifsc: 'HDFC0001234' }], vehicles: ['DL3CAB1234'] })])];
    await linkKnownOwners('case-1');
    expect(ownerships.map((o) => o.bankAccountId ?? o.vehicleId)).toEqual(['account:123456789012', 'vehicle:DL3CAB1234']);
  });

  it('waits for the statement when the form gives no IFSC, and does not choose between two banks', async () => {
    files = [file([party({ phones: [], accounts: [{ accountNumber: '123456789012' }] })])];
    expect(await linkKnownOwners('case-1')).toBe(0);
    accountsInCase = [{ id: 'acc-1', accountNumber: '123456789012' }];
    expect(await linkKnownOwners('case-1')).toBe(1);
    ownerships = [];
    accountsInCase.push({ id: 'acc-2', accountNumber: '123456789012' });
    expect(await linkKnownOwners('case-1')).toBe(0);
  });
});

describe('which record a form means', () => {
  it('looks only at records read from that file', async () => {
    await linkKnownOwners('case-1');
    expect(JSON.stringify(asked)).toContain('"evidenceFileId":"fir-1"');
  });
});
