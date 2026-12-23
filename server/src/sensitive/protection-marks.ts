/**
 * Marks a person of a case as protected, takes that back, and keeps every step. What stands is in `PersonCase.sensitivity`,
 * the same in every row of the person in the case, and in `Person.isMinor`, which is about the person and so counts in
 * every case. All masking reads those two; `person_protection_mark` says how they came about.
 */
import { audit } from '../audit/audit.service.js';
import { recordsBehind } from '../entity-resolution/decided-pairs.js';
import { casesHoldingPerson } from '../entity-resolution/merge.service.js';
import type { PersonProtectionMark, Prisma } from '../generated/prisma/client.js';
import type { PersonSensitivity } from '../generated/prisma/enums.js';
import { requestGraphProjection } from '../graph/request-projection.js';
import { AppError } from '../types/app-error.js';
import { sexualOffencesOf } from './sexual-offence.js';

type Tx = Prisma.TransactionClient;

export interface Protection {
  sensitivity: PersonSensitivity;
  under18: boolean;
}

export const MIN_REASON = 10;
export const CHANGED_MEANWHILE = 'Somebody has changed this mark in the meantime. Look at it again, then decide.';

/** The first of these that a row carries is the one that stands, should older rows of one person differ. */
const KINDS: PersonSensitivity[] = ['VICTIM_SEXUAL_OFFENCE', 'CHILD_IN_CONFLICT', 'CHILD_VICTIM_WITNESS'];
export const strongest = (rows: Array<{ sensitivity: string }>): PersonSensitivity =>
  KINDS.find((kind) => rows.some((row) => row.sensitivity === kind)) ?? 'NONE';

/** Another kind of mark counts as taking the first one away: it was somebody's decision. */
export const takesAway = (from: Protection, to: Protection): boolean =>
  (from.sensitivity !== 'NONE' && to.sensitivity !== from.sensitivity) || (from.under18 && !to.under18);

/** Papers of one case are linked one after the other under the same lock, so no new row of a person slips past a mark. */
export const lockPeopleOf = (tx: Tx, caseId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`people-named:${caseId}`}))`;
/** A person can be marked from two cases at once. Taken after the lock of the case, and in order of the id where there are several. */
const lockPerson = (tx: Tx, personId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`person-protected:${personId}`}))`;

type Marks = Array<Pick<PersonProtectionMark, 'caseId' | 'under18To'>>;

/** All marks of a person, also those set on a record that was joined to this one since, oldest first. */
export async function marksOf(db: Pick<Tx, 'person' | 'entityResolutionCandidate' | 'personProtectionMark'>, personId: string) {
  const behind = [...(await recordsBehind(db, [personId])).keys()];
  return db.personProtectionMark.findMany({ where: { personId: { in: behind } }, orderBy: [{ createdAt: 'asc' }, { number: 'asc' }], include: { officer: { select: { name: true } } } });
}

/** Whether the newest mark of any other case says that the person is under 18. */
export const under18Elsewhere = (marks: Marks, caseId: string): boolean =>
  [...new Map(marks.filter((mark) => mark.caseId !== caseId).map((mark) => [mark.caseId, mark.under18To])).values()].some(Boolean);

export async function standingIn(db: Pick<Tx, 'personCase' | 'person'>, caseId: string, personId: string): Promise<Protection> {
  const [rows, person] = await Promise.all([
    db.personCase.findMany({ where: { caseId, personId }, select: { sensitivity: true } }),
    db.person.findUniqueOrThrow({ where: { id: personId }, select: { isMinor: true } }),
  ]);
  return { sensitivity: strongest(rows), under18: person.isMinor };
}

interface By {
  officerId?: string;
  reason?: string;
}

/** Writes one decision: the rows that stand, the step in the history, and the request to rebuild the graph without the name. */
async function write(tx: Tx, caseId: string, personId: string, from: Protection, to: Protection, by: By, sections: string[]) {
  const earlier = await tx.personProtectionMark.count({ where: { caseId, personId } });
  const mark = await tx.personProtectionMark.create({ data: {
    caseId, personId, number: earlier + 1, sensitivityFrom: from.sensitivity, sensitivityTo: to.sensitivity, under18From: from.under18, under18To: to.under18,
    origin: by.officerId ? 'OFFICER' : 'PROGRAM', officerId: by.officerId ?? null, reason: by.reason ?? null, sections,
    // Now, and not when this transaction began to wait for its turn.
    createdAt: new Date(),
  } });
  await tx.personCase.updateMany({ where: { caseId, personId }, data: { sensitivity: to.sensitivity } });
  if (from.under18 !== to.under18) {
    // One officer cannot take back what was said about the same person in another case.
    const isMinor = to.under18 || under18Elsewhere(await marksOf(tx, personId), caseId);
    await tx.person.update({ where: { id: personId }, data: { isMinor } });
  }
  await requestGraphProjection([caseId, ...await casesHoldingPerson(tx, personId)], tx);
  return mark;
}

/** An officer's decision. `version` is the number of marks the officer has seen; the right to decide was checked before. */
export async function decideProtection(
  tx: Tx, linkId: string, asked: { to: Protection; version: number; officerId: string; reason?: string; mayTakeAway: boolean },
): Promise<PersonProtectionMark | null> {
  const seen = await tx.personCase.findUnique({ where: { id: linkId }, select: { caseId: true } });
  if (!seen) throw AppError.notFound(404, 'This person is no longer in the case under this entry. Load the page again.');
  await lockPeopleOf(tx, seen.caseId);
  // Two records may have been joined while this waited.
  const link = await tx.personCase.findUnique({ where: { id: linkId }, select: { caseId: true, personId: true } });
  if (!link || link.caseId !== seen.caseId) throw AppError.conflict(409, CHANGED_MEANWHILE);
  await lockPerson(tx, link.personId);

  const from = await standingIn(tx, link.caseId, link.personId);
  if ((await marksOf(tx, link.personId)).length !== asked.version) throw AppError.conflict(409, CHANGED_MEANWHILE);
  if (from.sensitivity === asked.to.sensitivity && from.under18 === asked.to.under18) return null;
  if (takesAway(from, asked.to) && !(asked.mayTakeAway && (asked.reason ?? '').length >= MIN_REASON)) throw AppError.conflict(409, CHANGED_MEANWHILE);
  return write(tx, link.caseId, link.personId, from, asked.to, asked, await sexualOffencesOf(tx, link.caseId));
}

/**
 * In a case with a sexual offence among its sections every victim is protected at once. An officer who took that back is
 * not overruled, unless such a section was added since. Call it inside the transaction that made somebody a victim or
 * changed the sections, and pass what it returns to `recordProgramMarks` afterwards.
 */
export async function protectVictims(tx: Tx, caseId: string, only?: string): Promise<PersonProtectionMark[]> {
  const sections = await sexualOffencesOf(tx, caseId);
  if (sections.length === 0) return [];
  const victims = await tx.personCase.findMany({
    where: { caseId, role: 'VICTIM', ...(only && { personId: only }) }, select: { personId: true }, orderBy: { personId: 'asc' },
  });
  const made: PersonProtectionMark[] = [];
  for (const { personId } of victims) {
    await lockPerson(tx, personId);
    const from = await standingIn(tx, caseId, personId);
    if (from.sensitivity !== 'NONE') continue;
    const takenBack = (await marksOf(tx, personId)).filter((mark) => mark.caseId === caseId && mark.sensitivityFrom !== 'NONE' && mark.sensitivityTo === 'NONE').at(-1);
    if (takenBack && sections.every((section) => takenBack.sections.includes(section))) continue;
    made.push(await write(tx, caseId, personId, from, { ...from, sensitivity: 'VICTIM_SEXUAL_OFFENCE' }, {}, sections));
  }
  return made;
}

/** Ids only: the reason stands in the history of the mark, where it is masked like every text of the case. */
export const recordMark = (mark: PersonProtectionMark) => audit.record({
  action: 'WRITE', actorType: mark.officerId ? 'USER' : 'SYSTEM', outcome: 'SUCCESS', ...(mark.officerId && { userId: mark.officerId }), caseId: mark.caseId,
  resourceType: 'person-protection', resourceId: mark.personId,
  before: { sensitivity: mark.sensitivityFrom, under18: mark.under18From }, after: { sensitivity: mark.sensitivityTo, under18: mark.under18To },
  metadata: { markId: mark.id, origin: mark.origin, sections: mark.sections },
});

export async function recordProgramMarks(marks: PersonProtectionMark[]): Promise<void> {
  for (const mark of marks) await recordMark(mark);
}
