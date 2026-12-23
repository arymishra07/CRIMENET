import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { RiskEngineService } from './risk-engine.service.js';
import prisma from '../lib/db.js';
import { Role } from '../generated/prisma/client.js';

describe('RiskEngineService', () => {
  beforeEach(() => {
    prisma.user.findMany = mock().mockResolvedValue([
      { id: 'u1', role: Role.INSPECTOR, policeStationId: 's1' }
    ]);
    prisma.auditLog.count = mock().mockResolvedValue(5);
    prisma.tripwireHit.count = mock().mockResolvedValue(2);
    prisma.userRiskScore.create = mock().mockResolvedValue({});
  });

  it('computes risk score correctly', async () => {
    await RiskEngineService.evaluateAllUsers();

    expect(prisma.userRiskScore.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: 'u1',
        score: 150,
        band: 'HIGH',
      }),
    }));
  });
});
