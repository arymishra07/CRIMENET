/**
 * Accounts that already exist. Invitations live in invited-user.controller.ts.
 * Permission (userManagement) is checked in the route file.
 */
import type { Request, Response } from 'express';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { parsePagination } from '../validations/pagination.validation.js';
import { sessionUser } from '../auth/session-user.js';
import { assertNotOwnWork } from '../auth/own-work.js';
import { logAuditAction } from '../audit/audit.service.js';
import { resetSecondFactor } from '../auth/second-factor-reset.service.js';
import { AUTHENTICATOR_AGE, describeAuthenticator } from '../auth/authenticator-age.js';
import { demandFromAccount, demandFromStation } from '../auth/demand-authenticator.service.js';
import { demandAuthenticatorSchema, resetSecondFactorSchema } from '../validations/invited-user.validation.js';

export async function getUsers(req: Request, res: Response): Promise<void> {
  const { page, pageSize } = parsePagination(req.query);
  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      orderBy: { name: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        banned: true,
        twoFactorEnabled: true,
        twoFactors: { select: AUTHENTICATOR_AGE, take: 1 },
        policeStation: { select: { name: true } },
        _count: { select: { sessions: { where: { expiresAt: { gt: new Date() } } } } },
      },
    }),
    prisma.user.count(),
  ]);
  const data = rows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    stationName: row.policeStation?.name ?? null,
    suspended: row.banned,
    twoStepOn: row.twoFactorEnabled ?? false,
    authenticator: row.twoFactorEnabled && row.twoFactors[0] ? describeAuthenticator(row.twoFactors[0]) : null,
    openSessions: row._count.sessions,
  }));
  AppResponse.ok(res, 'Accounts fetched.', { data, total, page, pageSize });
}

/** The account named in the path, or in the body, refusing the caller's own when the change would lock them out. */
async function target(req: Request, ownAccountMessage?: string, id = req.params.id as string) {
  if (ownAccountMessage && id === sessionUser(req).id) throw AppError.badRequest(400, ownAccountMessage);
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true, email: true, banned: true } });
  if (!user) throw AppError.notFound(404, 'No such account.');
  return user;
}

async function record(req: Request, action: 'USER_BAN' | 'USER_UPDATE', userId: string, change: string) {
  await logAuditAction({
    userId: sessionUser(req).id,
    action,
    resourceType: 'user',
    resourceId: userId,
    metadata: { change },
  });
}

export async function suspendUser(req: Request, res: Response): Promise<void> {
  const user = await target(req, 'You cannot suspend your own account.');
  await prisma.$transaction([
    // Also over an emergency block that stands: from here on only an administrator opens the account.
    prisma.user.update({ where: { id: user.id }, data: { banned: true, banReason: 'Suspended by an administrator' } }),
    prisma.session.deleteMany({ where: { userId: user.id } }),
  ]);
  await record(req, 'USER_BAN', user.id, 'suspended');
  AppResponse.ok(res, 'Account suspended and signed out.', null);
}

export async function restoreUser(req: Request, res: Response): Promise<void> {
  const user = await target(req);
  const administratorId = sessionUser(req).id;
  const block = await prisma.emergencyBlock.findFirst({ where: { userId: user.id, liftedAt: null }, select: { id: true, blockedById: true } });
  assertNotOwnWork(administratorId, [block?.blockedById], 'You blocked this account, so somebody else has to lift the block.');
  // First, so that the account is never open again without it.
  if (user.banned) await demandFromAccount(user.id, { administratorId, reason: 'account restored after suspension' });
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { banned: false, banReason: null, banExpires: null } }),
    ...(block ? [prisma.emergencyBlock.updateMany({
      where: { id: block.id, liftedAt: null }, data: { liftedAt: new Date(), liftedById: administratorId, liftedReason: 'Restored by an administrator' },
    })] : []),
  ]);
  await record(req, 'USER_UPDATE', user.id, 'restored');
  AppResponse.ok(res, 'Account restored.', null);
}

export async function resetUserSecondFactor(req: Request, res: Response): Promise<void> {
  const { reason } = resetSecondFactorSchema.parse(req.body ?? {});
  const user = await target(req, 'Another administrator has to reset your own second factor.');
  await resetSecondFactor(user.id, { administratorId: sessionUser(req).id }, reason);
  AppResponse.ok(res, 'Second factor removed and the account signed out. A new one is set up at the next sign-in.', null);
}

export async function demandNewAuthenticator(req: Request, res: Response): Promise<void> {
  const { userId, policeStationId, reason, signOutNow } = demandAuthenticatorSchema.parse(req.body ?? {});
  const by = { administratorId: sessionUser(req).id, reason, signOutNow };
  const when = signOutNow ? 'Signed out; they change' : 'From their next sign-in they change';
  if (userId) {
    const user = await target(req, 'Change your own authenticator under Two-step verification.', userId);
    const accounts = await demandFromAccount(user.id, by);
    if (accounts === 0) throw AppError.conflict(409, 'This account has no authenticator yet. It sets one up at its next sign-in.');
    AppResponse.ok(res, `${when} the authenticator first.`, { accounts, ownAccountLeftOut: false });
    return;
  }
  const station = await prisma.policeStation.findUnique({ where: { id: policeStationId! }, select: { id: true } });
  if (!station) throw AppError.notFound(404, 'No such station.');
  const accounts = await demandFromStation(station.id, by);
  AppResponse.ok(res, `${when} the authenticator first.`, { accounts, ownAccountLeftOut: sessionUser(req).policeStationId === station.id });
}

export async function endUserSessions(req: Request, res: Response): Promise<void> {
  const user = await target(req, 'Use Sign out to end your own session.');
  const { count } = await prisma.session.deleteMany({ where: { userId: user.id } });
  await record(req, 'USER_UPDATE', user.id, 'sessions ended');
  AppResponse.ok(res, 'Signed out everywhere.', { ended: count });
}
