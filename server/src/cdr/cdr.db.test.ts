import { describe, expect, it, mock } from 'bun:test';

let failure: unknown = null;
let options: { timeout?: number } | undefined;

mock.module('../lib/db.js', () => ({
  default: {
    $transaction: async (_run: unknown, opts: { timeout?: number }) => {
      options = opts;
      throw failure;
    },
  },
}));

const { cdrQuery } = await import('./cdr.db.js');

describe('a call record search that runs too long', () => {
  it('is answered as a timeout, however Prisma reports the cancellation', async () => {
    failure = { code: 'P2010', meta: { code: '57014' }, message: 'Raw query failed' };
    await expect(cdrQuery('SELECT 1', ['c'])).rejects.toMatchObject({ statusCode: 408 });
    expect(options?.timeout).toBeGreaterThan(10_000);
  });

  it('leaves other failures as they are', async () => {
    failure = new Error('syntax error');
    await expect(cdrQuery('SELECT 1', ['c'])).rejects.toThrow('syntax error');
  });
});
