/**
 * The people whose protected names an officer has opened with a reason, for as long as this sign-in lasts. It is read
 * from the record of the opening and not from the session object, which is made anew for every request.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { resolveCaseAccess } from '../auth/case-access.service.js';
import { hasPermission } from '../auth/policy/index.js';
import { sessionUser } from '../auth/session-user.js';
import prisma from '../lib/db.js';
import { asyncHandler } from '../utils/async-handler.js';
import { loadProtection, maskDeep, maskWritten } from './protected-text.js';

const sessionIdOf = (req: Request) => (req.session as { session?: { id?: string } } | undefined)?.session?.id;

/**
 * With a case: what was opened for that case, for its own screens. Without one: for the pages about people.
 * Whoever has lost the right since, or their place in the case, sees the name no more.
 */
export async function shownNames(req: Request, caseId?: string): Promise<string[]> {
  const user = sessionUser(req);
  const sessionId = sessionIdOf(req);
  if (!sessionId || !hasPermission(user.role, 'person', 'viewSensitive')) return [];
  const opened = await prisma.personUnmaskLog.findMany({
    where: { sessionId, unmaskedById: user.id, ...(caseId && { personCase: { caseId } }) }, select: { personCase: { select: { personId: true, caseId: true } } },
  });
  const cases = [...new Set(opened.map((row) => row.personCase.caseId))];
  const open = new Set<string>();
  for (const id of cases) if ((await resolveCaseAccess(user, id, 'viewSensitive')).allowed) open.add(id);
  const ids = [...new Set(opened.filter((row) => open.has(row.personCase.caseId)).map((row) => row.personCase.personId))];
  // The mask over every answer looks here.
  Object.assign(req.session, { unmaskedPersonIds: ids });
  return ids;
}

/**
 * For a route about one case or one file: takes protected people out of what its answer says. WRITTEN looks where people
 * write or name things, ALL at every word (rows of a table have columns of any name), NUMBERS only at numbers.
 */
export function hideNames(caseOf: (req: Request) => Promise<string | null | undefined>, where: 'WRITTEN' | 'ALL' | 'NUMBERS' = 'WRITTEN'): RequestHandler {
  return asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
    // A file nobody knows has nothing to hide; the handler says so.
    const caseId = await caseOf(req);
    if (caseId) {
      const { mask, maskNumbers } = await loadProtection(caseId, await shownNames(req, caseId));
      const send = res.json.bind(res);
      res.json = (body: unknown) => send(where === 'WRITTEN' ? maskWritten(body, mask) : maskDeep(body, where === 'ALL' ? mask : maskNumbers));
    }
    next();
  });
}
