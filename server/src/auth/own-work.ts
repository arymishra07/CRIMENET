/**
 * Nobody decides on their own work. This is the one place that says so, and every approval asks here: exports, access
 * requests, emergency access, warrants, second reviews, changes to the graph, undone merges, faces and erasures.
 *
 * There is no exception for a station where nobody else can approve. The approval waits; `approversOf` names who could.
 */
import { hasPermission, type Action, type Resource, type Role } from './policy/index.js';
import { AppError } from '../types/app-error.js';

type Worker = string | null | undefined;

/** `workers`: whoever asked for it, handed in what it rests on, or decided it before. */
export const isOwnWork = (officerId: string, workers: readonly Worker[]): boolean => workers.includes(officerId);

export function assertNotOwnWork(officerId: string, workers: readonly Worker[], message = 'This is your own work, so somebody else has to approve it.'): void {
  if (isOwnWork(officerId, workers)) throw AppError.forbidden(403, message);
}

/** The accounts, as the database client or a transaction hands them out. */
interface Accounts {
  user: { findUnique(args: { where: { id: string }; select: { role: true; banned: true } }): PromiseLike<{ role: string | null; banned: boolean | null } | null> };
}

/**
 * The right to approve, as the account stands now. The session was read when the request came in; the role can have been
 * changed, or the account blocked, since then. Call it in the transaction that writes the decision.
 */
export async function assertMayStill(db: Accounts, officerId: string, resource: Resource, action: Action): Promise<void> {
  const account = await db.user.findUnique({ where: { id: officerId }, select: { role: true, banned: true } });
  if (!account?.role || account.banned || !hasPermission(account.role as Role, resource, action)) {
    throw AppError.forbidden(403, 'Your designation has changed since you opened this. You can no longer decide it.');
  }
}
