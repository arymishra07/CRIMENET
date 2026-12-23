/**
 * Which sections of a case are a sexual offence: what the catalogue says, and the sections that are one by their number
 * (BNS 64 to 71, IPC 376 and its letters, POCSO), because a catalogue may come without the mark.
 */
import type { OffenceSection, Prisma } from '../generated/prisma/client.js';

type Section = Pick<OffenceSection, 'code' | 'act' | 'title' | 'isSexualOffence'>;

const POCSO = /POCSO|protection of children from sexual offences/i;

export function isSexualOffence({ code, act, title, isSexualOffence: marked }: Section): boolean {
  if (marked) return true;
  if (act === 'SPECIAL') return POCSO.test(code) || POCSO.test(title);
  // The first number in the code is the section: "BNS_64", "BNS-65(2)", "IPC 376AB".
  const number = Number(/\d+/.exec(code)?.[0]);
  if (act === 'BNS') return number >= 64 && number <= 71;
  return act === 'IPC' && number === 376;
}

/** The codes of the sections recorded for a case that are a sexual offence, each once. */
export async function sexualOffencesOf(db: Pick<Prisma.TransactionClient, 'case'>, caseId: string): Promise<string[]> {
  const select = { code: true, act: true, title: true, isSexualOffence: true } as const;
  const found = await db.case.findUnique({
    where: { id: caseId }, select: { offenceSection: { select }, offenceSections: { select: { offenceSection: { select } } } },
  });
  const sections = [found?.offenceSection, ...(found?.offenceSections ?? []).map((row) => row.offenceSection)];
  return [...new Set(sections.filter((section) => !!section).filter(isSexualOffence).map((section) => section.code))].sort();
}
