import type { Request, Response } from 'express';
import { sessionUser } from '../auth/session-user.js';
import { noteAuditCase } from '../middleware/audit.middleware.js';
import { getClaim, getFinding, listClaims, listFindings } from '../provenance/provenance-view.service.js';
import { listClaimsQuerySchema, listFindingsQuerySchema, reviewBodySchema } from '../provenance/provenance.schemas.js';
import { recordReview, type ReviewTarget } from '../provenance/review.service.js';
import { AppResponse } from '../types/app-response.js';

export async function getClaims(req: Request, res: Response): Promise<void> {
  const query = listClaimsQuerySchema.parse(req.query);
  AppResponse.ok(res, 'Claims retrieved', await listClaims(req.params.caseId as string, query));
}

export async function getFindings(req: Request, res: Response): Promise<void> {
  const query = listFindingsQuerySchema.parse(req.query);
  AppResponse.ok(res, 'Findings retrieved', await listFindings(req.params.caseId as string, query));
}

export async function getOneClaim(req: Request, res: Response): Promise<void> {
  const claim = await getClaim(req.params.id as string);
  noteAuditCase(req, claim.caseId);
  AppResponse.ok(res, 'Claim retrieved', claim);
}

export async function getOneFinding(req: Request, res: Response): Promise<void> {
  const finding = await getFinding(req.params.id as string);
  noteAuditCase(req, finding.caseId);
  AppResponse.ok(res, 'Finding retrieved', finding);
}

export const reviewOf = (target: ReviewTarget) => async (req: Request, res: Response): Promise<void> => {
  const body = reviewBodySchema.parse(req.body ?? {});
  const review = await recordReview({ ...body, target, id: req.params.id as string, reviewerId: sessionUser(req).id });
  AppResponse.created(res, 'Decision recorded', review);
};
