import { describe, it, expect, beforeEach, mock } from 'bun:test';
import { CoiService } from './coi.service.js';
import prisma from '../lib/db.js';
import { env } from '../env.js';

describe('CoiService', () => {
  beforeEach(() => {
    // Reset DB state for testing
  });

  it('normalizes identifiers correctly', () => {
    expect(CoiService.normalizeIdentifier('John DOE ')).toBe('johndoe');
    expect(CoiService.normalizeIdentifier('123-456-7890')).toBe('1234567890');
    expect(CoiService.normalizeIdentifier('DL-14-AA-1234')).toBe('dl14aa1234');
  });

  it('hashes identifiers deterministically', () => {
    const hash1 = CoiService.hashIdentifier('johndoe');
    const hash2 = CoiService.hashIdentifier('johndoe');
    expect(hash1).toBe(hash2);
    expect(hash1).not.toBe('johndoe');
  });

  it('declares and detects a conflict', async () => {
    const mockDeclarations: any[] = [];
    
    (prisma as any).conflictDeclaration = {
      create: mock().mockImplementation(async (args: any) => {
        const decl = { id: 'c1', ...args.data };
        mockDeclarations.push(decl);
        return decl;
      }),
      findFirst: mock().mockImplementation(async (args: any) => {
        const { userId, identifierHash } = args.where;
        return mockDeclarations.find(d => 
          d.userId === userId && identifierHash.in.includes(d.identifierHash)
        ) || null;
      })
    } as any;

    await CoiService.declareConflict('u1', 'RELATIVE', 'John Doe');
    
    // Check match
    const hasConflict = await CoiService.hasConflict('u1', ['john doe']);
    expect(hasConflict).toBe(true);

    const noConflict = await CoiService.hasConflict('u1', ['Jane Doe']);
    expect(noConflict).toBe(false);

    // Other user
    const otherUserConflict = await CoiService.hasConflict('u2', ['john doe']);
    expect(otherUserConflict).toBe(false);
  });
});
