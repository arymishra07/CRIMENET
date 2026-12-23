/**
 * Once, after the installation of D-131: cases that were there before have victims the program would mark today. In
 * every case with a sexual offence among its sections it marks the victims without a mark. An officer who took a mark
 * back is not overruled. Without `--yes` it only says how many.
 *
 *   bun run protect:victims [--yes]
 */
import { parseArgs } from 'node:util';
import prisma from '../src/lib/db.js';
import { lockPeopleOf, protectVictims, recordProgramMarks } from '../src/sensitive/protection-marks.js';

class OnlyLooking extends Error {
  constructor(readonly count: number) { super('Nothing was changed.'); }
}

export async function protectKnownVictims(apply: boolean): Promise<{ cases: number; people: number }> {
  const victims = await prisma.personCase.findMany({ where: { role: 'VICTIM' }, select: { caseId: true }, distinct: ['caseId'], orderBy: { caseId: 'asc' } });
  const done = { cases: 0, people: 0 };
  for (const { caseId } of victims) {
    const count = await prisma.$transaction(async (tx) => {
      await lockPeopleOf(tx, caseId);
      const marks = await protectVictims(tx, caseId);
      if (!apply) throw new OnlyLooking(marks.length);
      return marks;
    }).then(async (marks) => (await recordProgramMarks(marks), marks.length), (error: unknown) => {
      if (error instanceof OnlyLooking) return error.count;
      throw error;
    });
    if (count > 0) done.cases += 1;
    done.people += count;
  }
  return done;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { yes: { type: 'boolean', default: false } } });
  const { cases, people } = await protectKnownVictims(values.yes);
  console.log(`${people} victims in ${cases} cases ${values.yes ? 'are protected now.' : 'would be protected. Nothing was changed. Run it again with --yes.'}`);
  await prisma.$disconnect();
}
