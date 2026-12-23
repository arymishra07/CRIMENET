/**
 * InvitedUser controller — POST and GET handlers for /api/invited-users.
 *
 * ADMIN-only. requirePermission("userManagement", ...) is applied in the
 * route file, not here.
 *
 * Pattern rules (PATTERNS.md §3):
 *   - Plain async functions — no asyncHandler wrapper.
 *   - Use schema.parse() — ZodError propagates via asyncHandler in the route.
 *   - Use AppError static factories for domain errors.
 *   - Use AppResponse static methods for success responses.
 */

import type { Request, Response } from 'express';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { createInvitedUserBodySchema, needsStation, updateRoleBodySchema } from '../validations/invited-user.validation.js';
import {
  createInvitedUser,
  listInvitedUsers,
} from '../repositories/invited-user.repository.js';
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { logAuditAction } from '../audit/audit.service.js';
import { changeRole, takeAccessAway } from '../auth/change-access.js';

// ── GET /api/invited-users ────────────────────────────────────────────────────

export async function getInvitedUsers(_req: Request, res: Response): Promise<void> {
  const invites = await listInvitedUsers();
  AppResponse.ok(res, 'Invited users fetched.', invites);
}

// ── POST /api/invited-users ───────────────────────────────────────────────────

export async function createInvite(req: Request, res: Response): Promise<void> {
  const body = createInvitedUserBodySchema.parse(req.body);
  const invitedById = req.session.user.id;

  if (!invitedById) {
    throw AppError.unauthorized(401, 'No authenticated user found in session.');
  }

  const email = body.email.toLowerCase().trim();

  const invite = await createInvitedUser({
    email,
    role: body.role,
    policeStationId: body.policeStationId ?? null,
    invitedById,
  });

  await logAuditAction({
    userId: req.session.user.id,
    action: 'INVITE_CREATE' as any,
    resourceType: 'user',
    resourceId: invite.id,
    metadata: { email, role: body.role },
    ipAddress: req.ip,
  });

  AppResponse.created(res, 'Invite created successfully.', invite);
}

// ── POST /api/invited-users/:id/revoke ────────────────────────────────────────

export async function revokeInvite(req: Request, res: Response): Promise<void> {
  const { invite, user } = await inviteAndAccount(req, 'You cannot take away your own access.');
  await takeAccessAway(invite, user?.id, { userId: req.session.user.id, ipAddress: req.ip });

  AppResponse.ok(res, 'Invite revoked.');
}

// ── POST /api/invited-users/:id/resend ────────────────────────────────────────

export async function resendInvite(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  
  
  
  const invite = await prisma.invitedUser.findUnique({ where: { id } });
  if (!invite) throw AppError.notFound(404, 'Invite not found.');
  if (invite.status !== 'PENDING') throw AppError.badRequest(400, 'Only pending invites can be resent.');

  const updated = await prisma.invitedUser.update({
    where: { id },
    data: { expiresAt: new Date(Date.now() + env.INVITE_TTL_HOURS * 60 * 60 * 1000) },
  });

  await logAuditAction({
    userId: req.session.user.id,
    action: 'INVITE_RESEND' as any,
    resourceType: 'user',
    resourceId: id,
    metadata: { email: updated.email },
    ipAddress: req.ip,
  });

  AppResponse.ok(res, 'Invite resent (expiry extended).');
}

// -- PATCH /api/invited-users/:id/role ---------------------------------------

export async function updateInviteRole(req: Request, res: Response): Promise<void> {
  const { role } = updateRoleBodySchema.parse(req.body);
  const { invite, user } = await inviteAndAccount(req, 'You cannot change your own role.');
  if (needsStation(role) && !invite.policeStationId) {
    throw AppError.badRequest(400, 'This role needs a police station, and the invitation has none.');
  }

  const updated = await changeRole(invite, user?.id, role, { userId: req.session.user.id, ipAddress: req.ip });

  AppResponse.ok(res, 'Role updated. The account has to sign in again.', updated);
}

/** The invitation in the path and the account made from it, if any. Refuses the caller's own. */
async function inviteAndAccount(req: Request, ownAccountMessage: string) {
  const invite = await prisma.invitedUser.findUnique({ where: { id: req.params.id as string } });
  if (!invite) throw AppError.notFound(404, 'Invite not found.');
  const user = await prisma.user.findUnique({ where: { email: invite.email }, select: { id: true } });
  if (user?.id === req.session.user.id) throw AppError.badRequest(400, ownAccountMessage);
  return { invite, user };
}
