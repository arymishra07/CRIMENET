import { describe, expect, it } from 'vitest';
import { isProtectedRoute } from '@/features/auth/lib/auth-routes';

describe('route gating', () => {
  it('protects every application page by default', () => {
    for (const path of ['/home', '/cases', '/cases/abc', '/people', '/map', '/cdr', '/money', '/ledger', '/verify', '/admin/users', '/anything-new']) {
      expect(isProtectedRoute(path), path).toBe(true);
    }
  });

  it('leaves the landing and sign-in pages public', () => {
    for (const path of ['/', '/login']) expect(isProtectedRoute(path), path).toBe(false);
  });
});
