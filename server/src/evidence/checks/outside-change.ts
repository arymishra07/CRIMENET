/** Whether the file, or the row about it, was changed without going through the application (M27). By which account is told elsewhere. */
import prisma from '../../lib/db.js';
import { entry, iso, type CheckReader } from './check-reader.js';
import type { CheckState } from './checks.schemas.js';

export const outsideChange: CheckReader = {
  async read(file) {
    const [open, settled, round] = await Promise.all([
      prisma.outsideChange.findFirst({ where: { evidenceFileId: file.id, state: 'OPEN' }, orderBy: { windowTo: 'desc' }, select: { windowTo: true } }),
      prisma.outsideChange.findFirst({ where: { evidenceFileId: file.id, state: 'CLOSED' }, orderBy: { closedAt: 'desc' }, select: { closedAt: true } }),
      prisma.storedFileCheck.findUnique({ where: { evidenceFileId: file.id }, select: { result: true, checkedAt: true } }),
    ]);
    const [state, text]: [CheckState, string] =
      open ? ['PROBLEM', 'This file, or the record about it, was changed without the application. An administrator and the officer in charge both have to look at it.']
      : !round ? ['NOT_FINISHED', 'The server has not looked for such a change yet.']
      : round.result !== 'MATCH' ? ['FAILED', 'The stored file could not be read to look for such a change.']
      : settled ? ['NO_PROBLEM_FOUND', 'Such a change was found earlier. Two people have looked at it, and the file and its record are right again.']
      : ['NO_PROBLEM_FOUND', 'No such change was found.'];
    return { checks: [entry(file, 'outside-change', 'Changes made without the application', 'INTEGRITY', state, text, { at: iso(open?.windowTo ?? round?.checkedAt) })] };
  },
};
