/**
 * Invited-user validation schemas.
 * Role values mirror the `Role` Prisma enum exactly.
 */
import { z } from 'zod';
import { Role } from '../auth/policy/index.js';

const roleSchema = z.enum(Role);

/** What these may do ends at their own station, so the account has to have one. */
const STATION_POSTS: string[] = [Role.INSPECTOR, Role.SUPERVISOR, Role.STATION_HEAD, Role.CYBER_SECURITY_HEAD, Role.UPLOADER];
export const needsStation = (role: string) => STATION_POSTS.includes(role);

export const updateRoleBodySchema = z.object({ role: roleSchema });

export const resetSecondFactorSchema = z.object({ reason: z.string().trim().min(10, 'Say why, and how you checked who is asking.').max(500) });

export const demandAuthenticatorSchema = z.object({
  userId: z.string().min(1).optional(),
  policeStationId: z.string().min(1).optional(),
  reason: z.string().trim().min(10, 'Say why, in at least 10 characters.').max(500),
  /** false: it takes effect at the next sign-in. */
  signOutNow: z.boolean().default(false),
}).refine((body) => Boolean(body.userId) !== Boolean(body.policeStationId), 'Name one account or one station.');

export const createInvitedUserBodySchema = z.object({
  email: z.string().email('A valid email address is required'),
  role: roleSchema,
  /**
   * Required for a post at a station: see needsStation.
   * Optional for ANALYST, FORENSIC_EXPERT, ADMIN, AUDIT_LOGGER, PROSECUTOR.
   */
  policeStationId: z.string().cuid('policeStationId must be a valid CUID').nullish(),
}).superRefine((data, ctx) => {
  if (needsStation(data.role) && !data.policeStationId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['policeStationId'],
      message: `policeStationId is required when role is ${data.role}`,
    });
  }
});

export type CreateInvitedUserBody = z.infer<typeof createInvitedUserBodySchema>;
