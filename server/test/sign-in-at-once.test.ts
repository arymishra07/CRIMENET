/** The same officer signs in twice at one moment. Both end the same old session; whoever comes second finds it gone. */
import { afterEach, expect, it, mock } from 'bun:test';
import { syncUserOnSessionCreate } from '../src/auth/invite-only.hook.js';
import prisma from '../src/lib/db.js';

const kept = { user: prisma.user, invitedUser: prisma.invitedUser, session: prisma.session };
afterEach(() => void Object.assign(prisma, kept));

it('lets the second sign-in through and leaves two sessions at most', async () => {
  const sessions = new Set(['oldest', 'older', 'newest']);
  const account = { id: 'officer', email: 'officer@police.example', banned: false };
  const gone = Object.assign(new Error('No record was found for a delete.'), { code: 'P2025' });
  Object.assign(prisma, {
    user: { findUnique: mock(async () => account), update: mock(async () => account) },
    invitedUser: { findUnique: mock(async () => ({ status: 'ACTIVE', role: 'INSPECTOR', policeStationId: 'station' })) },
    session: {
      findMany: mock(async () => [...sessions].reverse().map((id) => ({ id }))),
      delete: mock(async ({ where }: { where: { id: string } }) => { if (!sessions.delete(where.id)) throw gone; }),
      deleteMany: mock(async ({ where }: { where: { id: { in: string[] } } }) => ({ count: where.id.in.filter((id) => sessions.delete(id)).length })),
    },
  });

  const session = { userId: 'officer' };
  expect(await Promise.all([syncUserOnSessionCreate(session, null), syncUserOnSessionCreate(session, null)])).toEqual([{ data: session }, { data: session }]);
  expect([...sessions]).toEqual(['newest']);
});
