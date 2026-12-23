import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { importDatabase, newMemory, type ImportMemory } from '../../test/helpers/import-memory.js';
import { workingCopies } from '../../test/helpers/working-copies.js';

const CSV = 'date,narration,withdrawal,deposit,counterpartyaccount,counterpartyifsc\n15/04/2026,transfer,0.00,5000.00,998877665544,SBIN0001234\n';
const CDR = 'aparty,bparty,date,time\n9876543210,9123456780,15/04/2026,14:30:00\n';

let csv = CSV;
let memory: ImportMemory;

mock.module('../evidence/copies/working-copy.js', () => workingCopies(() => Buffer.from(csv)));
let ownersLinkedFor: string[] = [];
let linkingFails = false;
mock.module('../entity-resolution/known-owners.service.js', () => ({
  linkKnownOwners: async (caseId: string) => {
    if (linkingFails) throw new Error('database went away');
    ownersLinkedFor.push(caseId);
  },
}));
const matchesSuggestedFor: string[] = [];
mock.module('../entity-resolution/suggest-matches.service.js', () => ({
  suggestMatches: async (caseId: string) => void matchesSuggestedFor.push(caseId),
}));
mock.module('../lib/db.js', () => ({ default: importDatabase(() => memory) }));

const { commitImport, previewImport } = await import('./import.service.js');

const holderAccount = { accountNumber: '112233445566', ifsc: 'HDFC0000123', bankName: 'HDFC Bank' };

beforeEach(() => {
  csv = CSV;
  memory = newMemory({ sourceType: 'BANK_STATEMENT' });
  ownersLinkedFor = [];
  linkingFails = false;
});

describe('commitImport: owners the case already knows', () => {
  test('links them once the rows are in', async () => {
    memory.file.sourceType = 'CDR';
    csv = 'aparty,bparty,date,time,dir\n9876543210,9123456780,15/04/2026,14:30:00,MO\n';
    const mapping = { aParty: 'aparty', bParty: 'bparty', callDate: 'date', callTime: 'time', direction: 'dir' };
    await commitImport('ev', mapping, null, 'u1');
    expect(matchesSuggestedFor).toContain('case-1');
    expect(ownersLinkedFor).toEqual(['case-1']);
  });

  test('reads numbers without a country code for the country the officer named, and keeps that with the import', async () => {
    memory.file.sourceType = 'CDR';
    csv = 'aparty,bparty,date,time\n7035550143,+12025550143,15/04/2026,14:30:00\n';
    const mapping = { aParty: 'aparty', bParty: 'bparty', callDate: 'date', callTime: 'time' } as const;
    const seen = await previewImport('ev', mapping, undefined, 'CDR', 'US');
    expect(seen.stats.previewRows[0]).toMatchObject({ aParty: '+17035550143', bParty: '+12025550143' });
    expect(await commitImport('ev', mapping, null, 'u1', undefined, { country: 'US' })).toMatchObject({ inserted: 1, country: 'US' });
    expect(memory.updates[0]!.importSummary).toMatchObject({ country: 'US' });
  });

  test('leaves the import open to be run again when linking fails', async () => {
    linkingFails = true;
    await expect(commitImport('ev', undefined, null, 'u1', undefined, { holderAccount })).rejects.toThrow('database went away');
    expect(memory.updates).toEqual([]);
  });
});

describe('commitImport: the holder account', () => {
  test('creates the statement holder and links both sides of each transfer', async () => {
    const result = await commitImport('ev', undefined, null, 'u1', undefined, { holderAccount });

    expect(result.inserted).toBe(1);
    expect(memory.events).toEqual([{ topic: 'graph.project', payload: { caseId: 'case-1' } }]);
    expect(memory.accounts[0]).toMatchObject(holderAccount);
    expect(memory.accounts[1]).toMatchObject({ accountNumber: '998877665544', ifsc: 'SBIN0001234', bankName: 'SBIN' });
    expect(memory.transactions[0]).toMatchObject({ direction: 'CREDIT', toAccountId: 'acc-112233445566', fromAccountId: 'acc-998877665544' });
  });

  test('refuses an account id that has nothing to do with this case', async () => {
    await expect(commitImport('ev', undefined, null, 'u1', 'someone-elses-account')).rejects.toMatchObject({ statusCode: 404 });
    expect(memory.transactions).toEqual([]);
  });

  test('accepts an account already linked to this case', async () => {
    memory.linkedAccountIds = ['acc-9'];
    await commitImport('ev', undefined, null, 'u1', 'acc-9');
    expect(memory.transactions[0]).toMatchObject({ toAccountId: 'acc-9' });
  });
});

describe('commitImport: failed and unclassified files', () => {
  test('an import where every row fails is an error and can be repeated', async () => {
    memory.file.sourceType = 'CDR';
    csv = CDR;
    await expect(commitImport('ev', { aParty: 'nothing' }, null, 'u1')).rejects.toMatchObject({ statusCode: 422 });
    expect(memory.updates).toEqual([]);
    expect(memory.accounts).toEqual([]);
  });

  test('a stored summary that imported nothing does not block a new attempt', async () => {
    memory.file.sourceType = 'CDR';
    csv = CDR;
    memory.file.importSummary = { evidenceFileId: 'ev', inserted: 0, skipped: 0, errorRows: [], profileUsed: null };
    const result = await commitImport('ev', { aParty: 'aparty', bParty: 'bparty', callDate: 'date', callTime: 'time' }, null, 'u1');
    expect(result.inserted).toBe(1);
  });

  test('a file uploaded without a type is classified by the import', async () => {
    memory.file.sourceType = null;
    await expect(previewImport('ev')).rejects.toMatchObject({ statusCode: 400 });
    expect((await previewImport('ev', undefined, undefined, 'BANK_STATEMENT')).stats.validRows).toBe(1);
    expect(memory.updates).toEqual([]);

    await commitImport('ev', undefined, null, 'u1', undefined, { holderAccount, sourceType: 'BANK_STATEMENT' });
    expect(memory.updates[0]).toMatchObject({ sourceType: 'BANK_STATEMENT', processingStatus: 'COMPLETED' });
  });

  test('a file already classified cannot be reclassified by an import', async () => {
    memory.file.sourceType = 'FIR';
    await expect(commitImport('ev', undefined, null, 'u1', undefined, { sourceType: 'CDR' })).rejects.toMatchObject({ statusCode: 409 });
  });
});
