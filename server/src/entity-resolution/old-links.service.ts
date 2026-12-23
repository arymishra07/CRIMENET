/**
 * Records that were put together on a name alone, before that stopped. Nothing is changed or
 * deleted: the flag is worked out each time it is asked for, so that an officer can check them.
 */
import prisma from '../lib/db.js';
import { notToBeNamed } from '../people/people.access.js';
import { moveRecordSchema } from './merge.service.js';

export interface OldNameLink {
  personId: string;
  /** Null for a protected person. */
  fullName: string | null;
  /** Files of this case joined on the name. */
  files: number;
  /** Recorded both as a suspect and as a witness or victim. */
  roleConflict: boolean;
}

export async function oldNameLinks(caseId: string): Promise<OldNameLink[]> {
  const ofCase = { where: { evidenceFile: { caseId } } };
  const links = await prisma.personCase.findMany({
    where: { caseId, person: { mergedIntoId: null } },
    select: {
      personId: true,
      role: true,
      person: {
        select: {
          fullName: true,
          isMinor: true,
          identitySource: true,
          mentions: { ...ofCase, select: { id: true, evidenceFileId: true, confidence: true } },
          nameReadings: { ...ofCase, select: { evidenceFileId: true } },
          mergesAsTarget: { where: { undoneAt: null }, select: { sourceSnapshot: true } },
        },
      },
    },
  });

  const people = new Map(links.map((link) => [link.personId, link.person]));
  const found = [...people].flatMap(([personId, person]) => {
    const roles = links.filter((link) => link.personId === personId).map((link) => link.role);
    const merged = new Set(
      person.mergesAsTarget.flatMap((merge) => {
        const snapshot = moveRecordSchema.safeParse((merge.sourceSnapshot as { moved?: unknown } | null)?.moved);
        return snapshot.success ? snapshot.data.mentions : [];
      }),
    );
    // A certain mention added to a record that keeps its readings is an officer's own link.
    const byName = person.mentions.filter(
      (mention) => !merged.has(mention.id) && (mention.confidence < 1 || person.nameReadings.length === 0),
    );
    const files = person.identitySource === 'FIR_INFERRED' ? new Set(byName.map((mention) => mention.evidenceFileId)).size : 0;
    const roleConflict =
      person.mergesAsTarget.length === 0 && roles.includes('SUSPECT') && (roles.includes('WITNESS') || roles.includes('VICTIM'));
    return files > 1 || roleConflict ? [{ personId, person, files, roleConflict }] : [];
  });

  const marked = await notToBeNamed(found.map((row) => row.personId));
  return found.map(({ personId, person, files, roleConflict }) => ({
    personId,
    fullName: person.isMinor || marked.has(personId) ? null : person.fullName,
    files,
    roleConflict,
  }));
}
