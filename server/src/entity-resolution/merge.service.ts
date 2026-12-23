/**
 * Merging two person records and taking it back.
 *
 * A merge writes down every row it moved, dropped or changed, so that undoing it puts the
 * same rows back. Rows that would collide with the target's own, or would link the target to
 * itself, are dropped and kept in that record.
 */
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { AppError } from '../types/app-error.js';

type Tx = Prisma.TransactionClient;

const row = z.record(z.string(), z.unknown());
const ids = z.array(z.string());

export const moveRecordSchema = z.object({
  aliasesAdded: ids,
  targetWasMinor: z.boolean(),
  caseLinks: ids,
  droppedCaseLinks: z.array(
    z.object({ row, keptId: z.string(), keptSensitivity: z.string(), unmaskLogIds: ids }),
  ),
  faces: ids,
  ownership: ids,
  mentions: ids,
  droppedMentions: z.array(row),
  coOccurrencesAsA: ids,
  coOccurrencesAsB: ids,
  droppedCoOccurrences: z.array(row),
  associationsAsA: ids,
  associationsAsB: ids,
  droppedAssociations: z.array(row),
  candidatesAsCandidate: ids,
  candidatesAsSource: ids,
  // Absent from merges recorded before sightings were moved.
  proximities: ids.default([]),
});

export type MoveRecord = z.infer<typeof moveRecordSchema>;

/** Every case whose records a merge of this person would move. */
export async function casesHoldingPerson(tx: Tx, personId: string): Promise<string[]> {
  const [links, sightings, placed] = await Promise.all([
    tx.personCase.findMany({ where: { personId }, select: { caseId: true } }),
    tx.coOccurrence.findMany({
      where: { OR: [{ personAId: personId }, { personBId: personId }] },
      select: { caseId: true },
    }),
    tx.physicalProximity.findMany({ where: { personId }, select: { sourceEvidence: { select: { caseId: true } } } }),
  ]);
  const fromEvidence = placed.flatMap((p) => (p.sourceEvidence ? [p.sourceEvidence.caseId] : []));
  return [...new Set([...[...links, ...sightings].map((r) => r.caseId), ...fromEvidence])];
}

const idsOf = (rows: Array<{ id: string }>) => rows.map((r) => r.id);
const plain = <T>(value: T): Record<string, unknown> => JSON.parse(JSON.stringify(value));

export async function mergePeople(
  tx: Tx,
  sourceId: string,
  targetId: string,
  candidateId: string,
): Promise<MoveRecord> {
  if (sourceId === targetId) throw AppError.badRequest(400, 'A person cannot be merged into itself');

  const [source, target] = await Promise.all([
    tx.person.findUnique({ where: { id: sourceId } }),
    tx.person.findUnique({ where: { id: targetId } }),
  ]);
  if (!source || !target) throw AppError.notFound(404, 'Source or target person not found');
  if (source.mergedIntoId || target.mergedIntoId) {
    throw AppError.conflict(409, 'One of these records has already been merged');
  }

  const aliasesAdded = [...new Set([source.fullName, ...source.aliases])].filter(
    (alias): alias is string => !!alias && !target.aliases.includes(alias),
  );
  await tx.person.update({
    where: { id: targetId },
    data: {
      aliases: [...target.aliases, ...aliasesAdded],
      // A protection that applied to either record applies to the merged one.
      isMinor: target.isMinor || source.isMinor,
    },
  });

  const moved: MoveRecord = {
    aliasesAdded,
    targetWasMinor: target.isMinor,
    caseLinks: [],
    droppedCaseLinks: [],
    faces: [],
    ownership: [],
    mentions: [],
    droppedMentions: [],
    coOccurrencesAsA: [],
    coOccurrencesAsB: [],
    droppedCoOccurrences: [],
    associationsAsA: [],
    associationsAsB: [],
    droppedAssociations: [],
    candidatesAsCandidate: [],
    candidatesAsSource: [],
    proximities: [],
  };

  await moveCaseLinks(tx, sourceId, targetId, moved);
  await moveMentions(tx, sourceId, targetId, moved);
  await moveCoOccurrences(tx, sourceId, targetId, moved);
  await moveAssociations(tx, sourceId, targetId, moved);

  moved.faces = idsOf(await tx.faceEmbedding.findMany({ where: { personId: sourceId }, select: { id: true } }));
  await tx.faceEmbedding.updateMany({ where: { id: { in: moved.faces } }, data: { personId: targetId } });

  moved.proximities = idsOf(await tx.physicalProximity.findMany({ where: { personId: sourceId }, select: { id: true } }));
  await tx.physicalProximity.updateMany({ where: { id: { in: moved.proximities } }, data: { personId: targetId } });

  moved.ownership = idsOf(await tx.ownership.findMany({ where: { personId: sourceId }, select: { id: true } }));
  await tx.ownership.updateMany({ where: { id: { in: moved.ownership } }, data: { personId: targetId } });

  // Open proposals follow the record; decided ones stay as the history of what was decided.
  const open = { status: 'PENDING' as const, id: { not: candidateId } };
  moved.candidatesAsCandidate = idsOf(
    await tx.entityResolutionCandidate.findMany({ where: { ...open, candidatePersonId: sourceId }, select: { id: true } }),
  );
  await tx.entityResolutionCandidate.updateMany({
    where: { id: { in: moved.candidatesAsCandidate } },
    data: { candidatePersonId: targetId },
  });
  moved.candidatesAsSource = idsOf(
    await tx.entityResolutionCandidate.findMany({ where: { ...open, sourcePersonId: sourceId }, select: { id: true } }),
  );
  await tx.entityResolutionCandidate.updateMany({
    where: { id: { in: moved.candidatesAsSource } },
    data: { sourcePersonId: targetId },
  });

  await tx.person.update({ where: { id: sourceId }, data: { mergedIntoId: targetId } });
  return moved;
}

async function moveCaseLinks(tx: Tx, sourceId: string, targetId: string, moved: MoveRecord) {
  const [sourceLinks, targetLinks] = await Promise.all([
    tx.personCase.findMany({ where: { personId: sourceId }, include: { unmaskLogs: { select: { id: true } } } }),
    tx.personCase.findMany({ where: { personId: targetId } }),
  ]);
  const byKey = new Map(targetLinks.map((link) => [`${link.caseId}-${link.role}`, link]));

  for (const { unmaskLogs, ...link } of sourceLinks) {
    const kept = byKey.get(`${link.caseId}-${link.role}`);
    if (!kept) {
      await tx.personCase.update({ where: { id: link.id }, data: { personId: targetId } });
      moved.caseLinks.push(link.id);
      continue;
    }
    moved.droppedCaseLinks.push({
      row: plain(link),
      keptId: kept.id,
      keptSensitivity: kept.sensitivity,
      unmaskLogIds: idsOf(unmaskLogs),
    });
    if (kept.sensitivity === 'NONE' && link.sensitivity !== 'NONE') {
      await tx.personCase.update({ where: { id: kept.id }, data: { sensitivity: link.sensitivity } });
    }
    if (unmaskLogs.length) {
      await tx.personUnmaskLog.updateMany({
        where: { id: { in: idsOf(unmaskLogs) } },
        data: { personCaseId: kept.id },
      });
    }
    await tx.personCase.delete({ where: { id: link.id } });
  }
}

async function moveMentions(tx: Tx, sourceId: string, targetId: string, moved: MoveRecord) {
  const [sourceRows, targetRows] = await Promise.all([
    tx.personEvidenceMention.findMany({ where: { personId: sourceId } }),
    tx.personEvidenceMention.findMany({ where: { personId: targetId }, select: { evidenceFileId: true } }),
  ]);
  const held = new Set(targetRows.map((r) => r.evidenceFileId));
  for (const mention of sourceRows) {
    if (held.has(mention.evidenceFileId)) {
      moved.droppedMentions.push(plain(mention));
      await tx.personEvidenceMention.delete({ where: { id: mention.id } });
    } else {
      moved.mentions.push(mention.id);
      await tx.personEvidenceMention.update({ where: { id: mention.id }, data: { personId: targetId } });
    }
  }
}

async function moveCoOccurrences(tx: Tx, sourceId: string, targetId: string, moved: MoveRecord) {
  const rows = await tx.coOccurrence.findMany({
    where: { OR: [{ personAId: sourceId }, { personBId: sourceId }] },
  });
  for (const sighting of rows) {
    const personAId = sighting.personAId === sourceId ? targetId : sighting.personAId;
    const personBId = sighting.personBId === sourceId ? targetId : sighting.personBId;
    if (personAId === personBId) {
      moved.droppedCoOccurrences.push(plain(sighting));
      await tx.coOccurrence.delete({ where: { id: sighting.id } });
      continue;
    }
    if (sighting.personAId === sourceId) moved.coOccurrencesAsA.push(sighting.id);
    if (sighting.personBId === sourceId) moved.coOccurrencesAsB.push(sighting.id);
    await tx.coOccurrence.update({ where: { id: sighting.id }, data: { personAId, personBId } });
  }
}

async function moveAssociations(tx: Tx, sourceId: string, targetId: string, moved: MoveRecord) {
  const rows = await tx.familyOrAssociate.findMany({
    where: { OR: [{ personAId: sourceId }, { personBId: sourceId }] },
  });
  for (const association of rows) {
    const personAId = association.personAId === sourceId ? targetId : association.personAId;
    const personBId = association.personBId === sourceId ? targetId : association.personBId;
    const collides =
      personAId === personBId ||
      !!(await tx.familyOrAssociate.findFirst({
        where: { personAId, personBId, associationType: association.associationType },
        select: { id: true },
      }));
    if (collides) {
      moved.droppedAssociations.push(plain(association));
      await tx.familyOrAssociate.delete({ where: { id: association.id } });
      continue;
    }
    if (association.personAId === sourceId) moved.associationsAsA.push(association.id);
    if (association.personBId === sourceId) moved.associationsAsB.push(association.id);
    await tx.familyOrAssociate.update({ where: { id: association.id }, data: { personAId, personBId } });
  }
}

/**
 * Puts back exactly what `mergePeople` recorded. The protection of a person is the exception: what an officer or the
 * program decided about the joined record since then stands, and as nobody can say which of the two was meant, a mark
 * added since stays on both.
 */
export async function unmergePeople(tx: Tx, sourceId: string, targetId: string, moved: MoveRecord): Promise<void> {
  const [source, target] = await Promise.all([tx.person.findUnique({ where: { id: sourceId } }), tx.person.findUnique({ where: { id: targetId } })]);
  if (!source || !target) throw AppError.notFound(404, 'Target person not found');
  if (target.mergedIntoId) {
    throw AppError.conflict(409, 'The merged record was merged again. Undo that merge first.');
  }

  const minorSince = target.isMinor !== (moved.targetWasMinor || source.isMinor);
  await tx.person.update({
    where: { id: targetId },
    data: {
      aliases: target.aliases.filter((alias) => !moved.aliasesAdded.includes(alias)),
      isMinor: minorSince ? target.isMinor : moved.targetWasMinor,
    },
  });
  await tx.person.update({ where: { id: sourceId }, data: { mergedIntoId: null, isMinor: source.isMinor || (minorSince && target.isMinor) } });

  const stillOnTarget = (rowIds: string[]) => ({ where: { id: { in: rowIds }, personId: targetId }, data: { personId: sourceId } });
  await tx.personCase.updateMany(stillOnTarget(moved.caseLinks));
  await tx.faceEmbedding.updateMany(stillOnTarget(moved.faces));
  await tx.ownership.updateMany(stillOnTarget(moved.ownership));
  await tx.physicalProximity.updateMany(stillOnTarget(moved.proximities));
  await tx.personEvidenceMention.updateMany(stillOnTarget(moved.mentions));

  for (const dropped of moved.droppedCaseLinks) {
    const row = dropped.row as unknown as Prisma.PersonCaseUncheckedCreateInput;
    const kept = await tx.personCase.findUnique({ where: { id: dropped.keptId }, select: { sensitivity: true } });
    const atMerge = dropped.keptSensitivity === 'NONE' ? (row.sensitivity ?? 'NONE') : dropped.keptSensitivity;
    const markedSince = kept && kept.sensitivity !== atMerge;
    await tx.personCase.create({ data: { ...row, ...(markedSince && row.sensitivity === 'NONE' && { sensitivity: kept.sensitivity }) } });
    if (!markedSince) {
      await tx.personCase.updateMany({
        where: { id: dropped.keptId },
        data: { sensitivity: dropped.keptSensitivity as Prisma.PersonCaseUncheckedUpdateInput['sensitivity'] },
      });
    }
    if (dropped.unmaskLogIds.length) {
      await tx.personUnmaskLog.updateMany({
        where: { id: { in: dropped.unmaskLogIds } },
        data: { personCaseId: dropped.row['id'] as string },
      });
    }
  }
  for (const data of moved.droppedMentions) {
    await tx.personEvidenceMention.create({ data: data as unknown as Prisma.PersonEvidenceMentionUncheckedCreateInput });
  }
  for (const data of moved.droppedCoOccurrences) {
    await tx.coOccurrence.create({ data: data as unknown as Prisma.CoOccurrenceUncheckedCreateInput });
  }
  for (const data of moved.droppedAssociations) {
    await tx.familyOrAssociate.create({ data: data as unknown as Prisma.FamilyOrAssociateUncheckedCreateInput });
  }

  await tx.coOccurrence.updateMany({
    where: { id: { in: moved.coOccurrencesAsA }, personAId: targetId },
    data: { personAId: sourceId },
  });
  await tx.coOccurrence.updateMany({
    where: { id: { in: moved.coOccurrencesAsB }, personBId: targetId },
    data: { personBId: sourceId },
  });
  await tx.familyOrAssociate.updateMany({
    where: { id: { in: moved.associationsAsA }, personAId: targetId },
    data: { personAId: sourceId },
  });
  await tx.familyOrAssociate.updateMany({
    where: { id: { in: moved.associationsAsB }, personBId: targetId },
    data: { personBId: sourceId },
  });
  await tx.entityResolutionCandidate.updateMany({
    where: { id: { in: moved.candidatesAsCandidate }, candidatePersonId: targetId },
    data: { candidatePersonId: sourceId },
  });
  await tx.entityResolutionCandidate.updateMany({
    where: { id: { in: moved.candidatesAsSource }, sourcePersonId: targetId },
    data: { sourcePersonId: sourceId },
  });
}

/** The record as it is stored on the merge row. */
export const toSnapshot = (moved: MoveRecord): Prisma.InputJsonValue => JSON.parse(JSON.stringify({ moved }));
