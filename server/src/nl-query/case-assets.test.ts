/** Which phones, accounts and vehicles an officer can name when asking for a link in a case. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';

let read: Array<{ text: string; normalized: string | null }> = [];
let all: Array<{ id: string; plateNumber: string }> = [];
let listed: Array<{ id: string; plateNumber: string }> = [];
const asked: Record<string, any> = {};

mock.module('../lib/db.js', () => ({
  default: {
    phone: { findMany: async ({ where }: any) => ((asked.phone = where), [{ id: 'p-1', number: '+919876543210' }]) },
    bankAccount: { findMany: async ({ where }: any) => ((asked.account = where), []) },
    extractedEntity: { findMany: async () => read },
    vehicle: { findMany: async (args: any) => (args.where ? listed : all) },
  },
}));

const { caseAssets } = await import('./case-assets.js');
const plates = async () => (await caseAssets('case-1')).filter((a) => a.type === 'Vehicle').map((a) => a.id);

beforeEach(() => {
  read = [];
  all = [{ id: 'v-1', plateNumber: 'MH12AB1204' }, { id: 'v-other', plateNumber: 'UP32AB9999' }];
  listed = [];
});

describe('assets of a case', () => {
  it('include a number a file of this case lists under a person, even with no calls', async () => {
    await caseAssets('case-1');
    const claimed = { ownershipClaims: { some: { sourceEvidence: { caseId: 'case-1' } } } };
    expect(asked.phone.OR).toContainEqual(claimed);
    expect(asked.account.OR).toContainEqual(claimed);
  });

  it('match a plate as corrected when the scan misread it', async () => {
    read = [{ text: 'MH 12 AB 12O4', normalized: 'MH12AB1204' }];
    expect(await plates()).toEqual(['v-1']);
  });

  it('name a vehicle once when it is both read and listed, and never one from elsewhere', async () => {
    read = [{ text: 'MH 12 AB 1204', normalized: null }];
    listed = [{ id: 'v-1', plateNumber: 'MH12AB1204' }];
    expect(await plates()).toEqual(['v-1']);
  });
});
