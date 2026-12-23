import type { Request, Response } from 'express';
import { sessionUser } from '../auth/session-user.js';
import { sourceLinkBodySchema } from '../provenance/source-link.schemas.js';
import { listSourceLinks, proposeSourceLink } from '../provenance/source-link.service.js';
import { AppResponse } from '../types/app-response.js';

export async function getSourceLinks(req: Request, res: Response): Promise<void> {
  AppResponse.ok(res, 'Links between files retrieved', await listSourceLinks(req.params.caseId as string));
}

export async function addSourceLink(req: Request, res: Response): Promise<void> {
  const body = sourceLinkBodySchema.parse(req.body ?? {});
  const { id, created } = await proposeSourceLink({ ...body, caseId: req.params.caseId as string, officerId: sessionUser(req).id });
  if (created) AppResponse.created(res, 'Link added. It counts once it is accepted.', { id });
  else AppResponse.ok(res, 'This link is already listed', { id });
}
