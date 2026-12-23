import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppResponse } from '../types/app-response.js';
import { logAuditAction } from '../audit/audit.service.js';
import { sessionUser } from '../auth/session-user.js';
import { addMember, listCandidates, removeMember, TEAM_ROLES } from './case-team.service.js';

const id = z.string().trim().min(1).max(100);
export const addTeamMemberSchema = z.object({ userId: id, role: z.enum(TEAM_ROLES) });

async function record(req: Request, caseId: string, metadata: Record<string, string>): Promise<void> {
  await logAuditAction({
    userId: sessionUser(req).id,
    action: 'CASE_UPDATE',
    caseId,
    resourceType: 'case',
    resourceId: caseId,
    metadata,
    ipAddress: req.ip,
  });
}

export async function handleListCandidates(req: Request, res: Response): Promise<void> {
  AppResponse.ok(res, 'Officers who can be added.', await listCandidates(id.parse(req.params.caseId)));
}

export async function handleAddMember(req: Request, res: Response): Promise<void> {
  const caseId = id.parse(req.params.caseId);
  const { userId, role } = addTeamMemberSchema.parse(req.body ?? {});
  await addMember(caseId, userId, role, sessionUser(req).id);
  await record(req, caseId, { change: 'team_added', userId, role });
  AppResponse.created(res, 'Officer added to the case.');
}

export async function handleRemoveMember(req: Request, res: Response): Promise<void> {
  const caseId = id.parse(req.params.caseId);
  const userId = id.parse(req.params.userId);
  await removeMember(caseId, userId);
  await record(req, caseId, { change: 'team_removed', userId });
  AppResponse.ok(res, 'Officer removed from the case.');
}
