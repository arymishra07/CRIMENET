/**
 * Policy index — exports hasPermission() and the policy matrix.
 * Also re-exports types so callers only need to import from this module.
 */
export { CASE_ROLES, leadsStation, Role, STATION_LEADS } from './types.js';
export type { Resource, Action, Scope, Grant, ResourceMatrix, PolicyMatrix } from './types.js';
export { POLICY_MATRIX } from './matrix.js';

import { POLICY_MATRIX } from './matrix.js';
import type { Role, Resource, Action } from './types.js';

/**
 * Returns true when `role` holds a grant for (resource, action).
 * The generic "read" and "write" actions also satisfy specific actions:
 * - "write" satisfies create/update/archive/upload/decide/proposeWrite/approveWrite
 * - "read"  satisfies verify/search
 *
 * Nothing stands in for download, downloadOriginal, add, startCheck, block, liftBlock or viewSensitive.
 */
export function hasPermission(role: Role, resource: Resource, action: Action): boolean {
  const matrix = POLICY_MATRIX[role];
  if (!matrix) return false;
  const resourceGrants = matrix[resource];
  if (!resourceGrants) return false;

  if (resourceGrants[action]) return true;

  // Generic compat: "write" grant covers specific mutation actions
  if (action === 'create' || action === 'update' || action === 'archive' ||
      action === 'upload'  || action === 'decide' || action === 'proposeWrite' ||
      action === 'approveWrite' || action === 'unmerge' || action === 'invite' ||
      action === 'revoke'  || action === 'changeRole'   || action === 'manage' ||
      action === 'request' || action === 'approve' || action === 'assign' ||
      action === 'export'  || action === 'exportSensitive' || action === 'config') {
    if (resourceGrants['write']) return true;
  }

  // Generic compat: "read" grant covers specific read-like actions
  if (action === 'verify' || action === 'search' ||
      action === 'readOwn'  || action === 'eraseOwn') {
    if (resourceGrants['read']) return true;
  }

  return false;
}

/** Quick capability check (any action) for service-layer branching. */
export function hasAccess(role: Role, resource: Resource): boolean {
  const matrix = POLICY_MATRIX[role];
  if (!matrix) return false;
  const grants = matrix[resource];
  if (!grants) return false;
  return Object.keys(grants).length > 0;
}
