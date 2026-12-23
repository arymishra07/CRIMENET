import { expect, test, describe, mock, beforeEach } from 'bun:test';
import { executeGraphWriteProposal } from './graph-write-executor.service.js';
import prisma from '../lib/db.js';
import * as auditService from '../audit/audit.service.js';

describe('graph-write-executor', () => {
    beforeEach(() => {
        // Clear mocks
        prisma.personCase.findFirst = mock(async () => ({ id: 'pc1' })) as any;
        prisma.evidenceFile.findFirst = mock(async () => ({ id: 'ev1' })) as any;
        prisma.outboxEvent.create = mock(async () => ({ id: 'ob1' })) as any;
        prisma.coOccurrence.create = mock(async () => ({ id: 'co1' })) as any;
        prisma.familyOrAssociate.create = mock(async () => ({ id: 'fa1' })) as any;
        prisma.ownership.create = mock(async () => ({ id: 'ow1' })) as any;
        prisma.auditLog.create = mock(async () => ({})) as any;
        // The audit writer appends to the hash chain inside a transaction.
        prisma.auditLog.findFirst = mock(async () => null) as any;
        prisma.$transaction = mock(async (work: (tx: unknown) => unknown) =>
            work({ $executeRaw: async () => 0, auditLog: prisma.auditLog })) as any;
        (prisma.personEvidenceMention as any).create = mock(async () => ({ id: 'pm1' })) as any;
        (prisma.personEvidenceMention as any).findFirst = mock(async () => null) as any;
        prisma.familyOrAssociate.findFirst = mock(async () => null) as any;
        prisma.person.findUnique = mock(async () => ({ isMinor: false })) as any;
        prisma.ownership.findFirst = mock(async () => null) as any;
        prisma.ownership.update = mock(async () => ({ id: 'ow1' })) as any;
    });

    test('executes LinkPersonToEvidence by creating outbox event', async () => {
        const result = await executeGraphWriteProposal({
            type: 'LinkPersonToEvidence',
            personId: 'p1',
            evidenceFileId: 'e1',
            relationshipType: 'MENTIONED_IN',
            reasoning: 'test'
        }, 'user1', 'case1');

        expect(result).toEqual({ relationshipType: 'MENTIONED_IN' });
        expect(prisma.personEvidenceMention.create).toHaveBeenCalled();
        expect(prisma.outboxEvent.create).toHaveBeenCalled();
    });

    test('executes LinkPersonToPerson by creating Postgres record and outbox event', async () => {
        const result = await executeGraphWriteProposal({
            type: 'LinkPersonToPerson',
            personAId: 'p1',
            personBId: 'p2',
            relationshipType: 'FAMILY',
            reasoning: 'test'
        }, 'user1', 'case1');

        expect(result).toEqual({ relationshipType: 'FAMILY' });
        expect((prisma.familyOrAssociate.create as any).mock.calls[0][0].data).toMatchObject({ personAId: 'p1', personBId: 'p2', associationType: 'FAMILY' });
        expect(prisma.outboxEvent.create).toHaveBeenCalled();
    });

    test('does not record a sighting nobody gave a time or place for', async () => {
        const proposal = { type: 'LinkPersonToPerson', personAId: 'p1', personBId: 'p2', relationshipType: 'CO_OCCURRED_WITH', reasoning: 'test' };
        await expect(executeGraphWriteProposal(proposal as any, 'user1', 'case1')).rejects.toThrow('Invalid relationshipType');
        expect(prisma.coOccurrence.create).not.toHaveBeenCalled();
        expect(prisma.outboxEvent.create).not.toHaveBeenCalled();
    });

    test('executes LinkPersonToAsset by creating Postgres record and outbox event', async () => {
        const result = await executeGraphWriteProposal({
            type: 'LinkPersonToAsset',
            personId: 'p1',
            assetId: 'a1',
            assetType: 'Phone',
            reasoning: 'test'
        }, 'user1', 'case1');

        expect(result).toEqual({ relationshipType: 'OWNS' });
        expect(prisma.ownership.create).toHaveBeenCalled();
        expect(prisma.outboxEvent.create).toHaveBeenCalled();
    });

    test('does not record a pair of associates twice, in either order', async () => {
        prisma.person.findUnique = mock(async () => ({ isMinor: false })) as any;
        prisma.familyOrAssociate.findFirst = mock(async () => ({ id: 'fa1' })) as any;

        const result = await executeGraphWriteProposal({
            type: 'LinkPersonToPerson',
            personAId: 'p2',
            personBId: 'p1',
            relationshipType: 'ASSOCIATED_WITH',
            reasoning: 'test'
        }, 'user1', 'case1');

        expect(result).toEqual({ relationshipType: 'ASSOCIATED_WITH', alreadyRecorded: true });
        expect(prisma.familyOrAssociate.create).not.toHaveBeenCalled();
        expect(prisma.outboxEvent.create).not.toHaveBeenCalled();
    });

    test('confirms an unconfirmed holding and does not add a second row', async () => {
        prisma.ownership.findFirst = mock(async () => ({ id: 'ow1', confirmed: false })) as any;

        await executeGraphWriteProposal({
            type: 'LinkPersonToAsset',
            personId: 'p1',
            assetId: 'a1',
            assetType: 'Phone',
            reasoning: 'test'
        }, 'user1', 'case1');

        expect(prisma.ownership.update).toHaveBeenCalled();
        expect(prisma.ownership.create).not.toHaveBeenCalled();
    });

    test('fails cleanly if Postgres MATCH returns no rows', async () => {
        prisma.personCase.findFirst = mock(async () => null) as any;
        try {
            await executeGraphWriteProposal({
                type: 'LinkPersonToAsset',
                personId: 'p1',
                assetId: 'a1',
                assetType: 'Phone',
                reasoning: 'test'
            }, 'user1', 'case1');
            expect(false).toBe(true);
        } catch (e: any) {
            expect(e.message).toContain('Validation failed: Person');
        }
    });
});
