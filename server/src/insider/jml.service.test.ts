import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { JmlService } from './jml.service.js';
import prisma from '../lib/db.js';

describe('JmlService', () => {
  beforeEach(() => {
    prisma.session.deleteMany = mock().mockResolvedValue({ count: 1 });
    (prisma as any).viewerToken = { deleteMany: mock().mockResolvedValue({ count: 1 }) } as any;
    prisma.breakGlassGrant.updateMany = mock().mockResolvedValue({ count: 1 });
    prisma.caseAssignment.updateMany = mock().mockResolvedValue({ count: 1 });
    prisma.user.update = mock().mockResolvedValue({});
    prisma.registeredDevice.deleteMany = mock().mockResolvedValue({ count: 1 });
    prisma.recertificationCampaign.create = mock().mockResolvedValue({});
  });

  it('revokes access and suspends user on suspension event', async () => {
    await JmlService.processPersonnelEvent({
      userId: 'u1',
      eventType: 'suspension',
      effectiveDate: new Date().toISOString(),
    });

    expect(prisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(prisma.caseAssignment.updateMany).toHaveBeenCalled();
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'u1' },
      data: expect.objectContaining({ banned: true }),
    }));
  });

  it('handles transfer by revoking temporary access and starting recert', async () => {
    await JmlService.processPersonnelEvent({
      userId: 'u2',
      eventType: 'transfer',
      effectiveDate: new Date().toISOString(),
      newStationId: 's2',
    });

    expect(prisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u2' } });
    // Should NOT be banned
    expect(prisma.user.update).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ banned: true }),
    }));
    // Should start recertification
    expect(prisma.recertificationCampaign.create).toHaveBeenCalled();
  });

  it('writes a new station or role into the invitation, which every sign-in copies from', async () => {
    prisma.user.update = mock().mockResolvedValue({ email: 'officer@example.test' });
    prisma.invitedUser.updateMany = mock().mockResolvedValue({ count: 1 });
    const event = { userId: 'u2', effectiveDate: new Date().toISOString() };
    await JmlService.processPersonnelEvent({ ...event, eventType: 'transfer', newStationId: 's2' });
    await JmlService.processPersonnelEvent({ ...event, eventType: 'promotion', newRole: 'SUPERVISOR' });
    expect((prisma.invitedUser.updateMany as any).mock.calls.map((c: any) => c[0])).toEqual([
      { where: { email: 'officer@example.test' }, data: { policeStationId: 's2' } },
      { where: { email: 'officer@example.test' }, data: { role: 'SUPERVISOR' } },
    ]);
  });

  it('blocks the account before it ends the sessions, so none can be opened in between', async () => {
    const order: string[] = [];
    prisma.user.update = mock(async () => void order.push('blocked')) as any;
    prisma.session.deleteMany = mock(async () => void order.push('signed out')) as any;
    await JmlService.processPersonnelEvent({ userId: 'u1', eventType: 'suspension', effectiveDate: new Date().toISOString() });
    expect(order).toEqual(['blocked', 'signed out']);
  });
});

describe('dormant accounts', () => {
  it('are the ones with no sign-in on record, not everyone who is signed out tonight', async () => {
    const asked: any[] = [];
    prisma.auditLog.findMany = mock(async (query: any) => (asked.push(query), [{ userId: 'went-home' }])) as any;
    prisma.session.findMany = mock().mockResolvedValue([]);
    prisma.user.findMany = mock(async ({ where }: any) => (where.id.notIn.includes('went-home') ? [{ id: 'gone' }] : [{ id: 'gone' }, { id: 'went-home' }])) as any;
    prisma.user.update = mock().mockResolvedValue({});
    expect(await JmlService.disableDormantAccounts()).toBe(1);
    expect(asked[0].where).toMatchObject({ action: 'LOGIN' });
    // An account made last week has not had the time to become dormant.
    expect((prisma.user.findMany as any).mock.calls[0][0].where.createdAt.lt).toBeInstanceOf(Date);
  });
});
