import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { InsiderCaseService } from './insider-case.service.js';
import prisma from '../lib/db.js';

describe('InsiderCaseService', () => {
  it('requires two approvals to activate restriction', async () => {
    const mockRestriction = {
      id: 'r1',
      caseId: 'c1',
      type: 'EXPORT_FREEZE',
      status: 'PENDING',
      approval1Id: null,
      approval2Id: null,
    };

    prisma.insiderRestriction.findUnique = mock().mockResolvedValue(mockRestriction);
    prisma.insiderRestriction.update = mock().mockResolvedValue({ ...mockRestriction, approval1Id: 'a1' });

    // First approval
    await InsiderCaseService.approveRestriction('r1', 'a1');
    expect(prisma.insiderRestriction.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { approval1Id: 'a1' },
    }));

    // Update mock for second approval
    mockRestriction.approval1Id = 'a1' as any;
    prisma.insiderRestriction.update = mock().mockResolvedValue({ 
      ...mockRestriction, 
      approval2Id: 'a2',
      status: 'ACTIVE' 
    });

    // Second approval by DIFFERENT user
    await InsiderCaseService.approveRestriction('r1', 'a2');
    expect(prisma.insiderRestriction.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ approval2Id: 'a2', status: 'ACTIVE' }),
    }));
  });

  it('prevents same user from providing both approvals', async () => {
    const mockRestriction = {
      id: 'r1',
      status: 'PENDING',
      approval1Id: 'a1',
      approval2Id: null,
    };

    prisma.insiderRestriction.findUnique = mock().mockResolvedValue(mockRestriction);

    expect(InsiderCaseService.approveRestriction('r1', 'a1')).rejects.toThrow('Already approved by this user');
  });
});
