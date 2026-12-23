/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Two servers on one database; its own rows are removed at the end. */
import { afterAll, describe, expect, it, mock, setSystemTime } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { CHECK_HEADER, solve } from '../../scripts/browser-check.js';
import { emptyStore, memoryAuth, memoryDb } from '../helpers/sign-in.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('The browser check on a real database (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const clients = [1, 2].map(() => new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }));
  let turn = 0;
  /** Every call goes to the other connection pool, as with two server processes. */
  const either = (table: 'usedBrowserCheck' | 'signInCount') => new Proxy({}, { get: (_t, call: string) => (...args: unknown[]) => (clients[++turn % 2] as any)[table][call](...args) });
  const store = emptyStore();
  mock.module('../../src/lib/db.js', () => ({ default: { ...memoryDb(store), usedBrowserCheck: either('usedBrowserCheck'), signInCount: either('signInCount') } }));
  mock.module('../../src/audit/audit.service.js', () => {
    const record = async () => {};
    return { audit: { record, recordRead: record }, logAuditAction: record };
  });
  const { countTryOf, removeOldRows, triesOf, useOnce } = await import('../../src/auth/sign-in-counts.js');
  const { browser } = await memoryAuth(store);
  const SECRET = `invented-secret-${crypto.randomUUID()}`;
  const [db] = clients;
  const started = new Date(Date.now() - 1000);

  afterAll(async () => {
    await db!.usedBrowserCheck.deleteMany({ where: { expiresAt: { gt: started } } });
    await db!.signInCount.deleteMany({ where: { endsAt: { gt: started } } });
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  describe('two servers on one database', () => {
    it('let one of many requests with the same task through', async () => {
      const id = crypto.randomUUID();
      const answers = await Promise.all(Array.from({ length: 20 }, () => useOnce(id, Date.now() + 60_000)));
      expect(answers.filter(Boolean)).toHaveLength(1);
    });

    it('lose no try when many are counted at once', async () => {
      const counts = await Promise.all(Array.from({ length: 40 }, () => countTryOf(SECRET, 'sign-in/address/192.0.2.1')));
      expect(counts.map(({ count }) => count).sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
      expect((await triesOf(SECRET, 'sign-in/address/192.0.2.1')).count).toBe(40);
      expect((await triesOf(SECRET, 'sign-in/address/192.0.2.2')).count).toBe(0);
    });

    it('start one sign-in with Google for one task, through the real endpoint', async () => {
      const officer = browser('192.0.2.77');
      const check = { [CHECK_HEADER]: solve(await officer.task('sign-in')) };
      const answers = await Promise.all([1, 2, 3, 4].map(() => officer.send('POST', '/sign-in/social', { provider: 'google', callbackURL: '/home' }, check)));
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 428, 428, 428]);
    });

    it('remove what is over and keep what still counts', async () => {
      const [old, present] = [crypto.randomUUID(), crypto.randomUUID()];
      await useOnce(present, Date.now() + 600_000);
      await db!.usedBrowserCheck.create({ data: { id: old, expiresAt: new Date(Date.now() - 1000) } });
      // Once a minute at most, and the requests above have done it already.
      setSystemTime(new Date(Date.now() + 61_000));
      await removeOldRows();
      setSystemTime();
      expect(await db!.usedBrowserCheck.findMany({ where: { id: { in: [old, present] } }, select: { id: true } })).toEqual([{ id: present }]);
    });
  });
}
