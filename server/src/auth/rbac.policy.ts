/**
 * RBAC policy — backward-compatible re-export shim.
 *
 * All new code should import from "./policy/index.js" directly.
 * This file exists so existing imports from "./rbac.policy.js" still compile.
 */
export { Role, hasAccess, hasPermission, POLICY_MATRIX as RBAC_POLICY } from './policy/index.js';
export type { Resource, Action, Scope } from './policy/types.js';

// Legacy type alias (old code used `ResourceCapabilities` / `Scope[]`)
export type ResourceCapabilities = Record<string, string[]>;
