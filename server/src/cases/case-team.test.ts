import { beforeEach, describe, expect, it, mock } from 'bun:test';

let officer: { id: string; role?: string } | null = { id: 'u2' };
let member: { id: string; role: string } | null = null;
let owners = 1;
const upsert = mock(async (_args: unknown) => ({}));
const update = mock(async (_args: unknown) => ({}));

mock.module('../lib/db.js', () => ({
  default: {
    case: { findUnique: async () => ({ policeStationId: 'ps-1' }) },
    user: { findFirst: async () => officer },
    caseAssignment: { findFirst: async () => member, count: async () => owners, upsert, update },
  },
}));

const { addMember, removeMember } = await import('./case-team.service.js');

beforeEach(() => {
  officer = { id: 'u2' };
  member = null;
  owners = 1;
  upsert.mockClear();
  update.mockClear();
});

describe('case team', () => {
  it('adds an officer of the case’s station and records who added them', async () => {
    await addMember('c1', 'u2', 'CO_INVESTIGATOR', 'sup-1');
    const args = upsert.mock.calls[0]![0] as { create: Record<string, unknown> };
    expect(args.create).toMatchObject({ caseId: 'c1', userId: 'u2', role: 'CO_INVESTIGATOR', grantedById: 'sup-1' });
  });

  it('lets an account that may only upload hand files in, whatever part was asked for', async () => {
    officer = { id: 'u3', role: 'UPLOADER' };
    await addMember('c1', 'u3', 'OWNER', 'sup-1');
    expect(upsert.mock.calls[0]![0]).toMatchObject({ create: { userId: 'u3', role: 'UPLOAD_ONLY' }, update: { role: 'UPLOAD_ONLY' } });
  });

  it('refuses anyone who is not an active officer of that station', async () => {
    officer = null;
    await expect(addMember('c1', 'outsider', 'VIEWER', 'sup-1')).rejects.toMatchObject({ statusCode: 400 });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('does not change the role of someone already on the case', async () => {
    member = { id: 'a1', role: 'OWNER' };
    await expect(addMember('c1', 'u2', 'VIEWER', 'sup-1')).rejects.toMatchObject({ statusCode: 409 });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('will not remove the only owner', async () => {
    member = { id: 'a1', role: 'OWNER' };
    await expect(removeMember('c1', 'u1')).rejects.toMatchObject({ statusCode: 409 });
    expect(update).not.toHaveBeenCalled();
  });

  it('ends an investigator’s assignment without deleting it', async () => {
    member = { id: 'a2', role: 'CO_INVESTIGATOR' };
    await removeMember('c1', 'u2');
    expect(update).toHaveBeenCalledTimes(1);
  });
});
