/** Nobody approves their own work, and a designation counts as it stands when the approval is written. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';

const written: object[] = [];
let account: { role: string | null; banned: boolean | null } | null = { role: 'SUPERVISOR', banned: false };
mock.module('../src/lib/db.js', () => ({
  default: {
    user: { findUnique: async () => account },
    secondReview: { createMany: async ({ data }: { data: object[] }) => ({ count: written.length > 0 ? 0 : written.push(...data) }) },
  },
}));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record: async () => {} }, logAuditAction: async () => {} }));

const { assertMayStill, assertNotOwnWork, isOwnWork } = await import('../src/auth/own-work.js');
const { answerOnce } = await import('../src/provenance/second-review.service.js');
const db = (await import('../src/lib/db.js')).default;

beforeEach(() => {
  written.length = 0;
  account = { role: 'SUPERVISOR', banned: false };
});

describe('own work', () => {
  it('is what the officer asked for, handed in or decided, and nothing that has no author', () => {
    expect(isOwnWork('a', ['b', 'a'])).toBeTrue();
    expect(isOwnWork('a', ['b', null, undefined])).toBeFalse();
    expect(isOwnWork('a', [])).toBeFalse();
    expect(() => assertNotOwnWork('a', [null, 'a'])).toThrow('somebody else');
    expect(() => assertNotOwnWork('a', ['b'])).not.toThrow();
  });

  it('is judged by the designation the account has now', async () => {
    await assertMayStill(db, 'a', 'graph', 'approveWrite');
    for (const now of [{ role: 'INSPECTOR', banned: false }, { role: 'SUPERVISOR', banned: true }, { role: null, banned: false }, { role: 'CONSTABLE', banned: false }, null]) {
      account = now;
      await expect(assertMayStill(db, 'a', 'graph', 'approveWrite')).rejects.toMatchObject({ statusCode: 403 });
    }
  });
});

describe('the answer of a second officer', () => {
  const answer = (officerId: string) => answerOnce({
    caseId: 'c', id: 'f', authorId: 'author', officerId, answer: 'CONFIRMED' as never, reason: 'Looked at the page', target: { officerRunId: 'r' }, resourceType: 'finding',
  });

  it('is never the author\u2019s, whether inspector, supervisor or station head', async () => {
    for (const role of ['INSPECTOR', 'SUPERVISOR', 'STATION_HEAD']) {
      account = { role, banned: false };
      await expect(answer('author')).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(written).toEqual([]);
  });

  it('is one, also from two officers at the same moment', async () => {
    const answers = await Promise.allSettled([answer('second'), answer('third')]);
    expect(answers.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(written).toHaveLength(1);
  });

  it('is not taken from an analyst or an expert, nor after a change to one of them', async () => {
    for (const role of ['ANALYST', 'FORENSIC_EXPERT']) {
      account = { role, banned: false };
      await expect(answer('second')).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(written).toEqual([]);
  });
});
