import prisma from '../lib/db.js';
import { namesakes, notToBeNamed, type CaseScope } from './people.access.js';
import type { ListPeopleQuery } from './people.schemas.js';

export interface PersonSummaryDto {
  id: string;
  fullName: string | null;
  aliases: string[];
  gender: string | null;
  status: string;
  isMinor: boolean;
  isProtected: boolean;
  isRedacted: boolean;
  caseCount: number;
  identitySource: string | null;
}

export interface PeoplePageDto {
  total: number;
  page: number;
  pageSize: number;
  people: PersonSummaryDto[];
}

export async function listPeople(
  scope: CaseScope,
  query: ListPeopleQuery,
  unmaskedIds: string[],
): Promise<PeoplePageDto> {
  const { q, status, page, pageSize } = query;
  const asked = q ? { OR: [{ fullName: { contains: q, mode: 'insensitive' as const } }, { aliases: { has: q } }] } : null;
  // A second record with the name of a protected person would answer the same question.
  const same = asked
    ? await namesakes((await prisma.person.findMany({ where: { mergedIntoId: null, caseLinks: { some: { case: scope } }, ...asked }, select: { id: true } })).map((row) => row.id))
    : new Map<string, string>();
  const where = {
    mergedIntoId: null,
    caseLinks: { some: { case: scope } },
    ...(status ? { status } : {}),
    // A name search never matches a protected person: a hit would disclose the identity.
    ...(asked
      ? {
          AND: [
            { isMinor: false },
            { caseLinks: { none: { sensitivity: { not: 'NONE' as const } } } },
            ...(same.size > 0 ? [{ id: { notIn: [...same.keys()] } }] : []),
            asked,
          ],
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.person.count({ where }),
    prisma.person.findMany({
      where,
      select: {
        id: true,
        fullName: true,
        aliases: true,
        gender: true,
        status: true,
        isMinor: true,
        identitySource: true,
        caseLinks: { where: { case: scope }, select: { caseId: true } },
      },
      // Not by name: the position of a withheld name would give it away.
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const marked = await notToBeNamed(rows.map((row) => row.id));

  const people = rows.map((row) => {
    const isProtected = row.isMinor || marked.has(row.id);
    const isRedacted = isProtected && !unmaskedIds.includes(row.id) && !unmaskedIds.includes(marked.get(row.id) ?? row.id);
    return {
      id: row.id,
      fullName: isRedacted ? null : row.fullName,
      aliases: isRedacted ? [] : row.aliases,
      gender: row.gender,
      status: row.status,
      isMinor: row.isMinor,
      isProtected,
      isRedacted,
      caseCount: new Set(row.caseLinks.map((link) => link.caseId)).size,
      identitySource: isRedacted ? null : (row.identitySource ?? null),
    };
  });

  return { total, page, pageSize, people };
}
