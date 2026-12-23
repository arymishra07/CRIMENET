import { beforeEach, describe, expect, it, mock } from 'bun:test';

let inquiry: { id: string; userId: string } | null = null;
const created: unknown[] = [];
const increments: string[] = [];
const findMany = mock(async (_args: unknown) => [{ evidenceFileId: 'f1' }, { evidenceFileId: 'f2' }]);

mock.module('../lib/db.js', () => ({
  default: {
    caseNarrativeEmbedding: { findMany },
    preliminaryInquiry: {
      findFirst: async ({ where }: { where: { id?: string; userId: string } }) =>
        inquiry && inquiry.userId === where.userId && (!where.id || where.id === inquiry.id)
          ? { id: inquiry.id, expiresAt: new Date(Date.now() + 60_000) }
          : null,
      create: async (args: { data: unknown }) => {
        created.push(args.data);
        return { id: 'inq-new', expiresAt: new Date(Date.now() + 60_000) };
      },
      update: async ({ where }: { where: { id: string } }) => {
        increments.push(where.id);
        return { searchBudgetUsed: 1, expiresAt: new Date(Date.now() + 60_000) };
      },
    },
  },
}));
mock.module('../audit/audit.service.js', () => ({ logAuditAction: async () => undefined }));
mock.module('../env.js', () => ({ env: { CROSS_SCOPE_DAILY_BUDGET: 5, BLIND_HIT_INCLUDE_RESTRICTED: false } }));
mock.module('../auth/case-access.service.js', () => ({ buildCaseScope: async () => ({ id: { in: ['mine'] } }) }));

const { findInOtherCases } = await import('./cross-case-search.service.js');
const { createInquiry, consumeSearchBudget } = await import('./preliminary-inquiry.service.js');

const officer = { id: 'u1', role: 'INSPECTOR' as const, policeStationId: 'ps-1' };

beforeEach(() => {
  inquiry = null;
  created.length = 0;
  increments.length = 0;
  findMany.mockClear();
});

describe('findInOtherCases', () => {
  it('leaves out the officer’s own cases and restricted ones', async () => {
    expect(await findInOtherCases(officer, '9812345678')).toEqual(['f1', 'f2']);
    const where = (findMany.mock.calls[0]![0] as { where: Record<string, unknown> }).where;
    expect(where.case).toEqual({ NOT: { id: { in: ['mine'] } }, classification: { not: 'RESTRICTED' } });
    expect(where.textSnippet).toEqual({ contains: '9812345678', mode: 'insensitive' });
  });
});

describe('search budget', () => {
  it('keeps the inquiry of the last day, so a new one cannot reset the count', async () => {
    inquiry = { id: 'inq-old', userId: 'u1' };
    expect((await createInquiry({ userId: 'u1', reason: 'another search' })).id).toBe('inq-old');
    expect(created).toHaveLength(0);
  });

  it('does not spend another officer’s inquiry', async () => {
    inquiry = { id: 'inq-theirs', userId: 'someone-else' };
    await expect(consumeSearchBudget('u1', 'inq-theirs')).rejects.toMatchObject({ statusCode: 400 });
    expect(increments).toHaveLength(0);
  });
});
