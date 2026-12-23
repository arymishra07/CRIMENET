import { describe, expect, test } from 'bun:test';
import { inviteFirstAdmin } from '../src/auth/first-admin.js';

function fakeDb(invited: string[] = []) {
  const invites: Record<string, unknown>[] = [];
  const db = {
    invitedUser: {
      findUnique: async ({ where }: { where: { email: string } }) => (invited.includes(where.email) ? { email: where.email } : null),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        invites.push(data);
        return data;
      },
    },
    user: { findUnique: async () => null, create: async () => ({ id: 'system-user' }) },
  };
  return { db: db as unknown as Parameters<typeof inviteFirstAdmin>[0], invites };
}

describe('first administrator', () => {
  test('is invited as ADMIN, with the address in lower case', async () => {
    const { db, invites } = fakeDb();
    expect(await inviteFirstAdmin(db, ' Chief@Example.GOV.in ')).toBe('invited');
    expect(invites).toHaveLength(1);
    expect(invites[0]).toMatchObject({ email: 'chief@example.gov.in', role: 'ADMIN', status: 'PENDING', invitedById: 'system-user' });
  });

  test('is not invited twice', async () => {
    const { db, invites } = fakeDb(['chief@example.gov.in']);
    expect(await inviteFirstAdmin(db, 'chief@example.gov.in')).toBe('exists');
    expect(invites).toHaveLength(0);
  });

  test('does nothing when no address is set', async () => {
    const { db, invites } = fakeDb();
    expect(await inviteFirstAdmin(db, undefined)).toBe('not_set');
    expect(invites).toHaveLength(0);
  });
});
