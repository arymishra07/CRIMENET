/**
 * The one place a handler reads the signed-in user. `requireAuth` sets `req.session`
 * only, so nothing else on the request identifies the user.
 */
import type { Request } from 'express';
import { z } from 'zod';
import { AppError } from '../types/app-error.js';
import { Role } from './policy/types.js';

const sessionUserSchema = z.object({
  id: z.string().min(1),
  role: z.enum(Role),
  policeStationId: z.string().nullish(),
});

export interface SessionUser {
  id: string;
  role: Role;
  policeStationId: string | null;
}

export function sessionUser(req: Request): SessionUser {
  const raw: unknown = req.session?.user;
  if (!raw) throw AppError.unauthorized(401, 'Not authenticated');
  const parsed = sessionUserSchema.safeParse(raw);
  if (!parsed.success) {
    throw AppError.forbidden(403, 'Your account has no role assigned. Contact your admin.');
  }
  const { id, role, policeStationId } = parsed.data;
  return { id, role, policeStationId: policeStationId ?? null };
}
