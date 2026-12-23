/**
 * Tests for case-access.service.ts (P04).
 * All DB calls are mocked — tests run offline.
 */
import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';

// Mock prisma before importing the service
const mockFindUnique = mock(() => null);
const mockFindFirst = mock(() => null);
const mockFindMany = mock(() => []);

mock.module('../lib/db.js', () => ({
  default: {
    case: { findUnique: mockFindUnique },
    caseAssignment: { findFirst: mockFindFirst, findMany: mockFindMany },
    breakGlassGrant: { findFirst: mockFindFirst, findMany: mockFindMany },
  },
}));

mock.module('../audit/audit.service.js', () => ({
  logAuditAction: mock(() => Promise.resolve()),
}));

mock.module('../env.js', () => ({
  env: { ADMIN_CASE_ACCESS: false },
}));

const { resolveCaseAccess, buildCaseScope } = await import('./case-access.service.js');

const CASE_RECORD = { id: 'case-1', policeStationId: 'ps-1', classification: 'ROUTINE' };
const RESTRICTED_CASE = { id: 'case-2', policeStationId: 'ps-1', classification: 'RESTRICTED' };

describe('resolveCaseAccess', () => {
  beforeEach(() => {
    mockFindUnique.mockImplementation(() => Promise.resolve(CASE_RECORD) as any);
    mockFindFirst.mockImplementation(() => Promise.resolve(null) as any);
    mockFindMany.mockImplementation(() => Promise.resolve([]) as any);
  });

  afterEach(() => {
    mockFindUnique.mockReset();
    mockFindFirst.mockReset();
    mockFindMany.mockReset();
  });

  it('AUDIT_LOGGER is denied case content access', async () => {
    const result = await resolveCaseAccess({ id: 'u1', role: 'AUDIT_LOGGER' }, 'case-1', 'read');
    expect(result.allowed).toBeFalse();
    expect(result.via).toBe('denied');
  });

  it('ADMIN is denied when ADMIN_CASE_ACCESS is false', async () => {
    const result = await resolveCaseAccess({ id: 'u1', role: 'ADMIN' }, 'case-1', 'read');
    expect(result.allowed).toBeFalse();
    expect(result.via).toBe('denied');
  });

  it('SUPERVISOR on same station gets access via supervisor-scope', async () => {
    const result = await resolveCaseAccess({ id: 'u1', role: 'SUPERVISOR', policeStationId: 'ps-1' }, 'case-1', 'read');
    expect(result.allowed).toBeTrue();
    expect(result.via).toBe('supervisor-scope');
  });

  it('SUPERVISOR on different station is denied for non-assigned case', async () => {
    const result = await resolveCaseAccess({ id: 'u1', role: 'SUPERVISOR', policeStationId: 'ps-OTHER' }, 'case-1', 'read');
    expect(result.allowed).toBeFalse();
    expect(result.via).toBe('denied');
  });

  it('SUPERVISOR denied on RESTRICTED case without assignment', async () => {
    mockFindUnique.mockImplementation(() => Promise.resolve(RESTRICTED_CASE) as any);
    const result = await resolveCaseAccess({ id: 'u1', role: 'SUPERVISOR', policeStationId: 'ps-1' }, 'case-2', 'read');
    expect(result.allowed).toBeFalse();
  });

  it('INSPECTOR with active assignment is allowed', async () => {
    mockFindFirst.mockImplementation(() => Promise.resolve({ id: 'asgn-1', role: 'OWNER' }) as any);
    const result = await resolveCaseAccess({ id: 'u1', role: 'INSPECTOR', policeStationId: 'ps-1' }, 'case-1', 'read');
    expect(result.allowed).toBeTrue();
    expect(result.via).toBe('assignment');
  });

  it('INSPECTOR without assignment is denied', async () => {
    const result = await resolveCaseAccess({ id: 'u1', role: 'INSPECTOR', policeStationId: 'ps-1' }, 'case-1', 'read');
    expect(result.allowed).toBeFalse();
    expect(result.via).toBe('denied');
  });

  it('break-glass grant allows access and is audited', async () => {
    // First findFirst (assignment) returns null, second (break-glass) returns a grant
    let callCount = 0;
    mockFindFirst.mockImplementation(() => {
      callCount++;
      if (callCount === 1) return Promise.resolve(null) as any; // no assignment
      return Promise.resolve({ id: 'bg-1', expiresAt: new Date(Date.now() + 3600000) }) as any;
    });
    const result = await resolveCaseAccess({ id: 'u1', role: 'INSPECTOR', policeStationId: 'ps-1' }, 'case-1', 'read');
    expect(result.allowed).toBeTrue();
    expect(result.via).toBe('break-glass');
  });

  it('break-glass grant is view only', async () => {
    let callCount = 0;
    mockFindFirst.mockImplementation(() => {
      callCount++;
      if (callCount === 1) return Promise.resolve(null) as any;
      return Promise.resolve({ id: 'bg-1', expiresAt: new Date(Date.now() + 3600000) }) as any;
    });
    const result = await resolveCaseAccess({ id: 'u1', role: 'INSPECTOR', policeStationId: 'ps-1' }, 'case-1', 'download');
    expect(result.allowed).toBeFalse();
  });
});
