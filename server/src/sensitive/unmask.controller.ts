import type { Request, Response } from 'express';
import { sessionUser } from '../auth/session-user.js';
import { AppResponse } from '../types/app-response.js';
import { AppError } from '../types/app-error.js';
import { logUnmaskAction } from './sensitivity.service.js';
import { unmaskBodySchema } from './protection.schemas.js';
import { shownNames } from './shown-names.js';
import prisma from '../lib/db.js';

export const unmaskController = {
  /** Opens one name for one officer until they sign out. The route has checked the right, the case and a fresh code. */
  async unmaskPerson(req: Request, res: Response) {
    const { personCaseId, personId, reason, authorisation } = unmaskBodySchema.parse(req.body);
    const user = sessionUser(req);

    // A hidden name is listed without the id of the person, so the entry in the case is enough.
    const personCase = await prisma.personCase.findUnique({ where: { id: personCaseId }, include: { person: true } });
    if (!personCase || (personId !== undefined && personCase.personId !== personId)) {
      throw AppError.notFound(404, 'PersonCase not found');
    }

    const sessionId = (req.session as { session?: { id?: string } }).session?.id;
    await logUnmaskAction({ personId: personCase.personId, personCaseId, caseId: personCase.caseId, userId: user.id, reason, authorisation, sessionId });

    // Read back from what was just written, as every later request does: the answer below is not masked for this officer.
    await shownNames(req, personCase.caseId);
    return AppResponse.ok(res, 'The name is shown to you until you sign out.', personCase.person);
  }
};
