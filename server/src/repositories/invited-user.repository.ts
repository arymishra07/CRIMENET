/**
 * InvitedUser repository — all direct Prisma calls for the InvitedUser model.
 *
 * Controllers and services never call `prisma.invitedUser.*` directly.
 */

import prisma from '../lib/db.js';
import type { Role } from '../auth/rbac.policy.js';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface CreateInvitedUserInput {
  email: string;
  role: Role;
  policeStationId?: string | null;
  invitedById: string;
}

// ── Queries ───────────────────────────────────────────────────────────────────

export async function listInvitedUsers() {
  return prisma.invitedUser.findMany({
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      email: true,
      role: true,
      policeStationId: true,
      status: true,
      createdAt: true,
      activatedAt: true,
      expiresAt: true,
      invitedBy: {
        select: { id: true, name: true, email: true },
      },
    },
  });
}

// ── Mutations ─────────────────────────────────────────────────────────────────

export async function createInvitedUser(data: CreateInvitedUserInput) {
  const { env } = await import('../env.js');
  return prisma.invitedUser.create({
    data: {
      email: data.email,
      role: data.role,
      policeStationId: data.policeStationId ?? null,
      invitedById: data.invitedById,
      expiresAt: new Date(Date.now() + env.INVITE_TTL_HOURS * 60 * 60 * 1000),
      // status defaults to PENDING in the schema
    },
    select: {
      id: true,
      email: true,
      role: true,
      policeStationId: true,
      status: true,
      createdAt: true,
    },
  });
}
