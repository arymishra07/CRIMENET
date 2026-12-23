import { describe, expect, mock, test } from 'bun:test';
import { nobodyProtected } from '../../test/helpers/nobody-protected.js';

const accounts = [
  { id: 'mine', accountNumber: '111', ifsc: 'HDFC0000001', bankName: 'HDFC', holderName: '=HYPERLINK("x")', caseId: 'case-1' },
  { id: 'theirs', accountNumber: '222', ifsc: 'HDFC0000001', bankName: 'HDFC', holderName: 'B', caseId: 'case-2' },
];

type Where = { id: { in: string[] }; OR?: Array<{ transactionsSent?: { some: { caseId: string } } }> };

mock.module('../lib/db.js', () => ({
  default: {
    bankAccount: {
      findMany: async ({ where }: { where: Where }) => {
        const scope = where.OR?.[0]?.transactionsSent?.some.caseId;
        return accounts.filter((a) => where.id.in.includes(a.id) && (scope === undefined || a.caseId === scope));
      },
    },
    // An account of a protected person: test/integration/protected-marks.test.ts.
    ...nobodyProtected,
  },
}));

const { generateWatchList } = await import('./watch-list.service.js');

describe('watch list', () => {
  test('refuses the whole export when any account belongs to another case', async () => {
    await expect(generateWatchList('case-1', ['mine', 'theirs'], 'Officer')).rejects.toMatchObject({ statusCode: 404 });
  });

  test('exports the accounts of the case, with cells that cannot run as formulas', async () => {
    const { csv, letterTemplate } = await generateWatchList('case-1', ['mine', 'mine'], 'Officer');
    expect(csv).toContain(`"111","HDFC0000001","HDFC","'=HYPERLINK(""x"")"`);
    expect(letterTemplate).toContain('Account: 111');
    expect(letterTemplate).not.toContain('222');
  });
});
