/**
 * Merges two person records and undoes it against a real Postgres, then compares every row
 * with what was there before. One transaction, always rolled back.
 */
import type { Prisma, PrismaClient } from '../../src/generated/prisma/client.js';
import { casesHoldingPerson, mergePeople, moveRecordSchema, unmergePeople } from '../../src/entity-resolution/merge.service.js';

class Rollback extends Error {}

const tag = `merge-scenario-${Date.now()}`;

async function seed(tx: Prisma.TransactionClient) {
  const user = await tx.user.create({ data: { id: tag, name: 'Scenario user', email: `${tag}@example.invalid` } });
  const station = await tx.policeStation.create({ data: { name: tag, code: tag, district: 'd', state: 's' } });
  const openCase = (n: number) =>
    tx.case.create({
      data: {
        firNumber: `${tag}-${n}`,
        firYear: 2026,
        policeStationId: station.id,
        offenseType: 'THEFT',
        narrative: 'scenario',
        occurredAt: new Date('2026-01-01T00:00:00Z'),
        registeredAt: new Date('2026-01-01T00:00:00Z'),
      },
    });
  const [one, two] = [await openCase(1), await openCase(2)];
  const person = (name: string, extra: Partial<Prisma.PersonCreateInput> = {}) =>
    tx.person.create({ data: { fullName: name, ...extra } });
  const source = await person('Ramesh K', { aliases: ['Rameshwar'], isMinor: true });
  const target = await person('Ramesh Kumar', { aliases: ['RK'] });
  const third = await person('Third person');

  const link = (personId: string, caseId: string, sensitivity: 'NONE' | 'CHILD_IN_CONFLICT' = 'NONE') =>
    tx.personCase.create({ data: { personId, caseId, role: 'SUSPECT', sensitivity } });
  // The same role in the same case on both records: the source link is dropped, its protection kept.
  const protectedLink = await link(source.id, one.id, 'CHILD_IN_CONFLICT');
  await link(target.id, one.id);
  await link(source.id, two.id);
  await tx.personUnmaskLog.create({
    data: { personCaseId: protectedLink.id, unmaskedById: user.id, unmaskReason: 'scenario' },
  });

  const sighting = (personAId: string, personBId: string) =>
    tx.coOccurrence.create({
      data: { caseId: one.id, personAId, personBId, occurredAt: new Date('2026-01-02T00:00:00Z') },
    });
  await sighting(source.id, third.id);
  await sighting(source.id, target.id); // would become a self-link

  const associate = (personAId: string, personBId: string) =>
    tx.familyOrAssociate.create({ data: { personAId, personBId, associationType: 'ASSOCIATE' } });
  await associate(third.id, source.id);
  await associate(target.id, third.id);
  await associate(source.id, third.id); // collides with the target's own

  const phone = await tx.phone.create({ data: { number: `SENDER:${tag}` } });
  await tx.ownership.create({ data: { personId: source.id, assetType: 'PHONE', phoneId: phone.id } });

  return { source, target, third, caseIds: [one.id, two.id] };
}

async function snapshot(tx: Prisma.TransactionClient, ids: string[]) {
  const by = { orderBy: { id: 'asc' as const } };
  const either = { OR: [{ personAId: { in: ids } }, { personBId: { in: ids } }] };
  return {
    people: await tx.person.findMany({
      where: { id: { in: ids } },
      select: { id: true, fullName: true, aliases: true, isMinor: true, mergedIntoId: true },
      ...by,
    }),
    links: await tx.personCase.findMany({ where: { personId: { in: ids } }, ...by }),
    unmasks: await tx.personUnmaskLog.findMany({ where: { personCase: { personId: { in: ids } } }, ...by }),
    sightings: await tx.coOccurrence.findMany({ where: either, ...by }),
    associations: await tx.familyOrAssociate.findMany({ where: either, ...by }),
    ownerships: await tx.ownership.findMany({ where: { personId: { in: ids } }, ...by }),
  };
}

export const EXPECTED = {
  casesMoved: 2,
  afterMerge: {
    aliases: ['RK', 'Ramesh K', 'Rameshwar'],
    targetIsMinor: true,
    sourceMergedIntoTarget: true,
    targetLinks: ['CHILD_IN_CONFLICT', 'NONE'],
    unmaskLogKept: 1,
    selfLinks: 0,
    sourceRows: 0,
    targetPhones: 1,
  },
  restoredExactly: true,
};

export async function runMergeScenario(db: PrismaClient): Promise<unknown> {
  let result: unknown;
  await db
    .$transaction(
      async (tx) => {
        const { source, target, third, caseIds } = await seed(tx);
        const ids = [source.id, target.id, third.id];
        const before = await snapshot(tx, ids);
        const held = await casesHoldingPerson(tx, source.id);

        const moved = await mergePeople(tx, source.id, target.id, 'no-candidate');
        const merged = await snapshot(tx, ids);
        const mergedTarget = merged.people.find((p) => p.id === target.id)!;

        // The record goes through JSON on its way into the database and back.
        await unmergePeople(tx, source.id, target.id, moveRecordSchema.parse(JSON.parse(JSON.stringify(moved))));
        const after = await snapshot(tx, ids);

        result = {
          casesMoved: held.filter((id) => caseIds.includes(id)).length,
          afterMerge: {
            aliases: [...mergedTarget.aliases].sort(),
            targetIsMinor: mergedTarget.isMinor,
            sourceMergedIntoTarget: merged.people.find((p) => p.id === source.id)!.mergedIntoId === target.id,
            targetLinks: merged.links.filter((l) => l.personId === target.id).map((l) => l.sensitivity).sort(),
            unmaskLogKept: merged.unmasks.length,
            selfLinks: [...merged.sightings, ...merged.associations].filter((r) => r.personAId === r.personBId).length,
            sourceRows: [...merged.links, ...merged.ownerships].filter((r) => r.personId === source.id).length,
            targetPhones: merged.ownerships.filter((o) => o.personId === target.id).length,
          },
          restoredExactly: JSON.stringify(after) === JSON.stringify(before),
        };
        throw new Rollback();
      },
      { timeout: 60_000 },
    )
    .catch((error) => {
      if (!(error instanceof Rollback)) throw error;
    });
  return result;
}
