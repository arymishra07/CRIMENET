import type { Request, Response } from 'express';
import type { CaseUser } from '../auth/case-access.service.js';
import { sessionUser } from '../auth/session-user.js';
import { answerContest, contestResult } from '../finance/contest.service.js';
import { answerCorrection, correctValue, withdrawCorrection } from '../finance/correction.service.js';
import { correctionBodySchema, secondReviewBodySchema, withdrawBodySchema } from '../provenance/correction.schemas.js';
import { contestBodySchema } from '../provenance/contest.schemas.js';
import { getFinding } from '../provenance/provenance-view.service.js';
import { caseIdOf } from '../provenance/review.service.js';
import { answerDecision, listCorrections } from '../provenance/second-review.service.js';
import { maskForCase } from '../sensitive/protected-text.js';
import { AppResponse } from '../types/app-response.js';

export async function getCorrections(req: Request, res: Response): Promise<void> {
  AppResponse.ok(res, 'Corrections retrieved', await listCorrections(req.params.caseId as string, sessionUser(req) as CaseUser));
}

export async function postCorrection(req: Request, res: Response): Promise<void> {
  const body = correctionBodySchema.parse(req.body ?? {});
  const { caseId, ...made } = await correctValue({ ...body, claimId: req.params.id as string, officerId: sessionUser(req).id });
  AppResponse.created(res, 'Correction recorded beside the reading', await maskForCase(caseId, made));
}

/** What the answers about one correction share. The route has checked the right on its case. */
async function about(req: Request) {
  const id = req.params.id as string;
  return { id, caseId: (await caseIdOf('claim', id))!, officerId: sessionUser(req).id };
}

export async function postWithdrawal(req: Request, res: Response): Promise<void> {
  const body = withdrawBodySchema.parse(req.body ?? {});
  const which = await about(req);
  AppResponse.created(res, 'Correction taken back', await maskForCase(which.caseId, await withdrawCorrection({ ...body, ...which })));
}

export async function postCorrectionAnswer(req: Request, res: Response): Promise<void> {
  const body = secondReviewBodySchema.parse(req.body ?? {});
  const which = await about(req);
  AppResponse.created(res, 'Answer recorded', await maskForCase(which.caseId, await answerCorrection({ ...body, ...which })));
}

export async function postContest(req: Request, res: Response): Promise<void> {
  const body = contestBodySchema.parse(req.body ?? {});
  const { caseId, ...made } = await contestResult({ ...body, findingId: req.params.id as string, officerId: sessionUser(req).id });
  const data = await maskForCase(caseId, made);
  if (made.answeredBefore) AppResponse.ok(res, 'This was checked before. Nothing was run again', data);
  else AppResponse.created(res, made.contest.recheck ? 'Recorded beside the result, and checked again' : 'Recorded beside the result. The check broke off', data);
}

export async function postContestAnswer(req: Request, res: Response): Promise<void> {
  const body = secondReviewBodySchema.parse(req.body ?? {});
  const which = await about(req);
  AppResponse.created(res, 'Answer recorded', await maskForCase(which.caseId, await answerContest({ ...body, ...which })));
}

export async function postDecisionAnswer(req: Request, res: Response): Promise<void> {
  const body = secondReviewBodySchema.parse(req.body ?? {});
  const { findingId } = await answerDecision({ ...body, id: req.params.id as string, officerId: sessionUser(req).id });
  AppResponse.created(res, 'Answer recorded', await getFinding(findingId));
}
