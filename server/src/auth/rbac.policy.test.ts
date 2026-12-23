import { describe, it, expect } from 'bun:test';
import { hasPermission, hasAccess, POLICY_MATRIX, Role } from './policy/index.js';
import type { Resource } from './policy/types.js';

describe('RBAC Policy — action-aware checks', () => {
  it('INSPECTOR can read+create cases but not archive or assign', () => {
    expect(hasPermission(Role.INSPECTOR, 'case', 'read')).toBeTrue();
    expect(hasPermission(Role.INSPECTOR, 'case', 'create')).toBeTrue();
    expect(hasPermission(Role.INSPECTOR, 'case', 'archive')).toBeFalse();
    expect(hasPermission(Role.INSPECTOR, 'case', 'assign')).toBeFalse();
  });

  it('SUPERVISOR can archive and assign cases', () => {
    expect(hasPermission(Role.SUPERVISOR, 'case', 'archive')).toBeTrue();
    expect(hasPermission(Role.SUPERVISOR, 'case', 'assign')).toBeTrue();
    expect(hasPermission(Role.SUPERVISOR, 'graph', 'approveWrite')).toBeTrue();
  });

  it('AUDIT_LOGGER cannot access case content (any action)', () => {
    expect(hasPermission(Role.AUDIT_LOGGER, 'case', 'read')).toBeFalse();
    expect(hasPermission(Role.AUDIT_LOGGER, 'case', 'write')).toBeFalse();
    expect(hasPermission(Role.AUDIT_LOGGER, 'evidence', 'read')).toBeFalse();
    expect(hasPermission(Role.AUDIT_LOGGER, 'graph', 'read')).toBeFalse();
  });

  it('AUDIT_LOGGER can read audit logs', () => {
    expect(hasPermission(Role.AUDIT_LOGGER, 'audit', 'read')).toBeTrue();
    expect(hasPermission(Role.AUDIT_LOGGER, 'audit', 'verify')).toBeTrue();
  });

  it('ADMIN has no case/evidence/graph permissions by default', () => {
    expect(hasPermission(Role.ADMIN, 'case', 'read')).toBeFalse();
    expect(hasPermission(Role.ADMIN, 'evidence', 'upload')).toBeFalse();
    expect(hasPermission(Role.ADMIN, 'graph', 'read')).toBeFalse();
  });

  it('ADMIN can manage users and stations', () => {
    expect(hasPermission(Role.ADMIN, 'user', 'invite')).toBeTrue();
    expect(hasPermission(Role.ADMIN, 'station', 'manage')).toBeTrue();
    expect(hasPermission(Role.ADMIN, 'system', 'config')).toBeTrue();
  });

  it('INSPECTOR has crossCaseSearch read permission', () => {
    expect(hasPermission(Role.INSPECTOR, 'crossCaseSearch', 'read')).toBeTrue();
  });

  it('ANALYST has read-only access to assigned cases', () => {
    expect(hasPermission(Role.ANALYST, 'case', 'read')).toBeTrue();
    expect(hasPermission(Role.ANALYST, 'case', 'create')).toBeFalse();
    expect(hasPermission(Role.ANALYST, 'evidence', 'upload')).toBeFalse();
  });

  it('FORENSIC_EXPERT can verify evidence but not write', () => {
    expect(hasPermission(Role.FORENSIC_EXPERT, 'evidence', 'verify')).toBeTrue();
    expect(hasPermission(Role.FORENSIC_EXPERT, 'evidence', 'upload')).toBeFalse();
    expect(hasPermission(Role.FORENSIC_EXPERT, 'case', 'create')).toBeFalse();
  });

  it('hasAccess is true iff the role has any grant for the resource', () => {
    expect(hasAccess(Role.INSPECTOR, 'case')).toBeTrue();
    expect(hasAccess(Role.AUDIT_LOGGER, 'case')).toBeFalse();
    expect(hasAccess(Role.ADMIN, 'user')).toBeTrue();
    expect(hasAccess(Role.ADMIN, 'evidence')).toBeFalse();
  });

  it('all roles in POLICY_MATRIX are known Role values', () => {
    const knownRoles = Object.values(Role);
    for (const roleStr of Object.keys(POLICY_MATRIX)) {
      expect(knownRoles).toContain(roleStr as any);
    }
  });
});
