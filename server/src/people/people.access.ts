/**
 * What a user may see about people. Every row is tied to a case before it is returned;
 * anything that cannot be tied to a readable case is left out.
 */
import { withSameName } from '../cases/case-entities.service.js';
import prisma from '../lib/db.js';

export type CaseScope = Record<string, unknown>;

export const REDACTED = '[REDACTED]';

/** Protected by their own record, or by a mark in any case. */
const IS_MARKED = { OR: [{ isMinor: true }, { caseLinks: { some: { sensitivity: { not: 'NONE' as const } } } }] };

/** The subset of `caseIds` that falls inside the user's case scope. */
export async function readableCaseIds(scope: CaseScope, caseIds: string[]): Promise<Set<string>> {
  if (caseIds.length === 0) return new Set();
  const rows = await prisma.case.findMany({
    where: { AND: [scope, { id: { in: [...new Set(caseIds)] } }] },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

/**
 * People carrying a sensitivity marking in ANY case (BNS s.72 / JJ Act s.74). Cases the user
 * cannot read count too: a protected identity is protected everywhere.
 */
export async function markedSensitive(personIds: string[]): Promise<Set<string>> {
  if (personIds.length === 0) return new Set();
  const rows = await prisma.personCase.findMany({
    where: { personId: { in: personIds }, sensitivity: { not: 'NONE' } },
    select: { personId: true },
  });
  return new Set(rows.map((row) => row.personId));
}

/** The cases in which somebody has to be hidden, so that a list does not look for names in every one. */
export async function casesWithProtected(caseIds: string[]): Promise<Set<string>> {
  if (caseIds.length === 0) return new Set();
  const rows = await prisma.personCase.findMany({
    where: { caseId: { in: caseIds }, person: IS_MARKED }, select: { caseId: true }, distinct: ['caseId'],
  });
  return new Set(rows.map((row) => row.caseId));
}

const named = { select: { fullName: true, nameNormalized: true, aliases: true } } as const;

/**
 * Of these, the records nobody marked that carry exactly the name of a protected person of a case they share, each
 * with that person: a second record of the same name would give the hidden one away.
 */
export async function namesakes(personIds: string[]): Promise<Map<string, string>> {
  if (personIds.length === 0) return new Map();
  const asked = await prisma.personCase.findMany({ where: { personId: { in: personIds }, person: { NOT: IS_MARKED } }, select: { personId: true, caseId: true, person: named } });
  if (asked.length === 0) return new Map();
  const marked = await prisma.personCase.findMany({
    where: { caseId: { in: [...new Set(asked.map((row) => row.caseId))] }, person: IS_MARKED }, select: { personId: true, caseId: true, person: named },
  });
  // One case at a time: the same name in another case is another matter.
  return new Map([...new Set(marked.map((row) => row.caseId))].flatMap((caseId) =>
    [...withSameName(marked.filter((row) => row.caseId === caseId), asked.filter((row) => row.caseId === caseId))]));
}

/**
 * Everybody among these who must not be named by a mark, each with whose mark it is: their own in any case, or that of
 * somebody with the same name. Who is under 18 stands on the person and is looked at by the caller.
 */
export async function notToBeNamed(personIds: string[]): Promise<Map<string, string>> {
  const [marked, same] = await Promise.all([markedSensitive(personIds), namesakes(personIds)]);
  return new Map([...[...marked].map((id) => [id, id] as const), ...same]);
}
