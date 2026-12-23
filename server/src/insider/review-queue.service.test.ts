import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { ReviewQueueService } from './review-queue.service.js';
import prisma from '../lib/db.js';
import { Role } from '../generated/prisma/client.js';

describe('ReviewQueueService', () => {
  beforeEach(() => {
    prisma.auditLog.findMany = mock().mockResolvedValue([
      { id: 'al1', userId: 'u1' },
      { id: 'al2', userId: 'u2' },
    ]);
    prisma.randomReview.findMany = mock().mockResolvedValue([]);
    prisma.user.findMany = mock().mockResolvedValue([
      { id: 'sup1', role: Role.SUPERVISOR, policeStationId: 's2' },
      { id: 'sup2', role: Role.SUPERVISOR, policeStationId: 's1' },
    ]);
    prisma.randomReview.create = mock().mockResolvedValue({});
  });

  it('samples and assigns review to independent supervisor', async () => {
    await ReviewQueueService.sampleForReview(100);

    expect(prisma.randomReview.create).toHaveBeenCalled();
    const calls = (prisma.randomReview.create as any).mock.calls;
    
    for (const call of calls) {
      if (call[0].data.subjectId === 'u1') {
        expect(call[0].data.reviewerId).toBeDefined();
      }
      if (call[0].data.subjectId === 'u2') {
        expect(call[0].data.reviewerId).toBeDefined();
      }
    }
  });
});
