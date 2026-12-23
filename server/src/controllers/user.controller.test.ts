import { afterEach, describe, expect, it, mock } from 'bun:test';
import * as realSessionUser from '../auth/session-user.js';

const deleted: string[] = [];
const updates: unknown[] = [];
const audited: Array<{ action: string; resourceId?: string }> = [];

mock.module('../lib/db.js', () => ({
  default: {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => (where.id === 'missing' ? null : { id: where.id, email: 'a@example.test' }),
      update: async (args: unknown) => { updates.push(args); return {}; },
    },
    session: {
      deleteMany: async ({ where }: { where: { userId: string } }) => { deleted.push(where.userId); return { count: 2 }; },
    },
    $transaction: async (work: Promise<unknown>[]) => Promise.all(work),
  },
}));
mock.module('../auth/session-user.js', () => ({
  ...realSessionUser,
  sessionUser: () => ({ id: 'me', role: 'ADMIN' }),
}));
mock.module('../audit/audit.service.js', () => ({
  logAuditAction: async (entry: { action: string; resourceId?: string }) => { audited.push(entry); },
}));

const { endUserSessions, suspendUser } = await import('./user.controller.js');

const response = () => {
  const res = { status: () => res, json: () => res } as never;
  return res;
};
const request = (id: string) => ({ params: { id } }) as never;

afterEach(() => { deleted.length = 0; updates.length = 0; audited.length = 0; });

describe('account actions', () => {
  it('suspending blocks the account, ends its sessions and is written down', async () => {
    await suspendUser(request('other'), response());
    expect(updates).toEqual([{ where: { id: 'other' }, data: { banned: true, banReason: 'Suspended by an administrator' } }]);
    expect(deleted).toEqual(['other']);
    expect(audited).toMatchObject([{ action: 'USER_BAN', resourceId: 'other' }]);
  });

  it('refuses to lock the administrator out of their own account', async () => {
    await expect(suspendUser(request('me'), response())).rejects.toThrow('your own account');
    await expect(endUserSessions(request('me'), response())).rejects.toThrow('Sign out');
    expect(deleted).toEqual([]);
    expect(audited).toEqual([]);
  });

  it('says so when the account does not exist', async () => {
    await expect(suspendUser(request('missing'), response())).rejects.toThrow('No such account');
    expect(updates).toEqual([]);
  });
});
