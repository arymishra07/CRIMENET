/** The mark on a person of a case: what stands, how it came about, and the decision of an officer. */
import type { Request, Response } from 'express';
import { resolveCaseAccess } from '../auth/case-access.service.js';
import { hasPermission } from '../auth/policy/index.js';
import { FRESH_CODE_NEEDED, gaveSecondFactorRecently, needsSecondFactor } from '../auth/session-rules.js';
import { sessionUser, type SessionUser } from '../auth/session-user.js';
import prisma from '../lib/db.js';
import { noteAuditCase } from '../middleware/audit.middleware.js';
import { namesakes } from '../people/people.access.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { hideInAnswer } from './protected-text.js';
import { decideProtection, marksOf, MIN_REASON, recordMark, standingIn, takesAway, under18Elsewhere } from './protection-marks.js';
import { protectionBodySchema, type ProtectionView } from './protection.schemas.js';
import { sexualOffencesOf } from './sexual-offence.js';
import { shownNames } from './shown-names.js';

/** The case comes from the entry of the person, never from the caller. */
export async function caseOfLink(req: Request): Promise<string> {
  const link = await prisma.personCase.findUnique({ where: { id: String(req.params.linkId) }, select: { caseId: true } });
  if (!link) throw AppError.notFound(404, 'No such person in a case.');
  return link.caseId;
}

const may = async (user: SessionUser, caseId: string, resource: 'case' | 'person', action: 'update' | 'viewSensitive') =>
  hasPermission(user.role, resource, action) && (await resolveCaseAccess(user, caseId, action)).allowed;

async function viewOf(linkId: string, user: SessionUser): Promise<ProtectionView> {
  const { caseId, personId } = await prisma.personCase.findUniqueOrThrow({ where: { id: linkId }, select: { caseId: true, personId: true } });
  const [standing, marks, sections, other, same, mayChange, mayTakeAway] = await Promise.all([
    standingIn(prisma, caseId, personId), marksOf(prisma, personId), sexualOffencesOf(prisma, caseId),
    prisma.personCase.count({ where: { personId, caseId: { not: caseId }, sensitivity: { not: 'NONE' } } }), namesakes([personId]),
    may(user, caseId, 'case', 'update'), may(user, caseId, 'person', 'viewSensitive'),
  ]);
  return {
    caseId, ...standing, version: marks.length, elsewhere: other > 0 || under18Elsewhere(marks, caseId), sameName: same.has(personId), sections,
    mayChange, mayTakeAway: mayChange && mayTakeAway,
    // What was decided in another case is not told here.
    history: marks.filter((mark) => mark.caseId === caseId).reverse().map((mark) => ({
      id: mark.id, at: mark.createdAt.toISOString(), origin: mark.origin, by: mark.officer?.name ?? null, reason: mark.reason, sections: mark.sections,
      from: { sensitivity: mark.sensitivityFrom, under18: mark.under18From }, to: { sensitivity: mark.sensitivityTo, under18: mark.under18To },
    })),
  };
}

const answer = async (req: Request, view: ProtectionView) => hideInAnswer(view.caseId, view, await shownNames(req, view.caseId));

export async function getProtection(req: Request, res: Response): Promise<void> {
  const view = await viewOf(String(req.params.linkId), sessionUser(req));
  noteAuditCase(req, view.caseId);
  AppResponse.ok(res, 'Protection of this person', await answer(req, view));
}

/** The route has checked that the officer may change the case. Taking protection away asks for more. */
export async function postProtection(req: Request, res: Response): Promise<void> {
  const user = sessionUser(req);
  const linkId = String(req.params.linkId);
  const { version, reason, ...to } = protectionBodySchema.parse(req.body);
  const { caseId, personId } = await prisma.personCase.findUniqueOrThrow({ where: { id: linkId }, select: { caseId: true, personId: true } });

  const lowers = takesAway(await standingIn(prisma, caseId, personId), to);
  if (lowers) {
    if (!(await may(user, caseId, 'person', 'viewSensitive'))) {
      throw AppError.forbidden(403, 'Only an officer who may see protected names can take protection away.');
    }
    if ((reason ?? '').length < MIN_REASON) throw AppError.badRequest(400, `Say in at least ${MIN_REASON} letters why the protection is taken away or changed.`);
    if (needsSecondFactor(req.session.user) && !gaveSecondFactorRecently(req.session.session, req.session.user)) {
      res.status(403).json(FRESH_CODE_NEEDED);
      return;
    }
  }
  const mark = await prisma.$transaction((tx) => decideProtection(tx, linkId, { to, version, officerId: user.id, reason: reason || undefined, mayTakeAway: lowers }));
  if (mark) await recordMark(mark);
  AppResponse.ok(res, mark ? 'The mark is kept.' : 'This is what stands already.', await answer(req, await viewOf(linkId, user)));
}
