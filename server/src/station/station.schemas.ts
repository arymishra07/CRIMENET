/** Sign-in security, posts and log of one station: what the web app sends and gets. */
import { z } from 'zod';
import '../openapi/setup.js';

const text = z.string().nullable();
const reason = z.string().trim().min(10, 'Say why, in at least 10 letters.').max(500);

export const reasonBody = z.strictObject({ reason });
export const demandBody = z.strictObject({
  reason,
  /** false: it takes effect at the next sign-in. */
  signOutNow: z.boolean().default(false),
});

export const signInAccount = z.object({
  id: z.string(),
  name: z.string(),
  role: z.string(),
  suspended: z.boolean(),
  twoStepOn: z.boolean(),
  authenticator: z.object({ setUpAt: text, setUpBefore: text, dueAt: z.string(), state: z.enum(['ok', 'due_soon', 'overdue', 'demanded']) }).nullable(),
  openSessions: z.number(),
  /** The emergency block that stands. Null also for an account an administrator suspended. */
  block: z.object({ reason: z.string(), blockedBy: z.string(), blockedAt: z.string() }).nullable(),
  isYou: z.boolean(),
}).openapi('StationAccount');
export type SignInAccount = z.infer<typeof signInAccount>;

/** One entry of the audit log without the case, the file, or any text somebody typed. */
export const stationLogEntry = z.object({
  seq: z.string(),
  at: z.string(),
  officer: z.string(),
  action: z.string(),
  outcome: z.string(),
  aboutCase: z.boolean(),
  /** The account a change was about, when it is one of this station. */
  account: text,
  change: text,
  ipAddress: text,
}).openapi('StationLogEntry');
export type StationLogEntry = z.infer<typeof stationLogEntry>;
export const stationLogQuery = z.object({ before: z.string().regex(/^\d{1,18}$/).optional() });

export const appointmentBody = z.strictObject({ email: z.email('Give a valid email address').max(254), role: z.string() });
export const appointmentRoleBody = z.strictObject({ role: z.string() });
export const appointments = z.object({
  /** What a station head may appoint to. */
  roles: z.array(z.string()),
  posts: z.array(z.object({
    /** Of the invitation. */
    id: z.string(),
    email: z.string(),
    name: text,
    role: z.string(),
    status: z.string(),
    invitedAt: z.string(),
    /** False: this post is filled by an administrator, or it is your own. */
    mayChange: z.boolean(),
  })),
}).openapi('StationAppointments');
export type Appointments = z.infer<typeof appointments>;
