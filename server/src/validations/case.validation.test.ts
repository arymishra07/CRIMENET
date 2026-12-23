import { describe, expect, it } from 'bun:test';
import { createCaseBodySchema, refusedEdit } from './case.validation.js';

describe('archiving a case', () => {
  it('cannot be done by editing the status', () => {
    expect(refusedEdit('OPEN', 'ARCHIVED')).toBe('archive-by-edit');
    expect(refusedEdit('CLOSED', 'ARCHIVED')).toBe('archive-by-edit');
  });

  it('leaves an archived case unchangeable, whatever the edit', () => {
    expect(refusedEdit('ARCHIVED', 'OPEN')).toBe('archived');
    expect(refusedEdit('ARCHIVED', undefined)).toBe('archived');
  });

  it('does not stand in the way of other edits', () => {
    expect(refusedEdit('OPEN', 'UNDER_INVESTIGATION')).toBeNull();
    expect(refusedEdit('UNDER_INVESTIGATION', undefined)).toBeNull();
  });

  it('cannot register a case already archived', () => {
    const body = {
      firNumber: 'X-1',
      firYear: 2026,
      policeStationId: 's1',
      offenseType: 'Theft',
      narrative: 'Text',
      occurredAt: '2026-12-01',
      registeredAt: '2026-12-01',
    };
    expect(createCaseBodySchema.safeParse(body).success).toBe(true);
    expect(createCaseBodySchema.safeParse({ ...body, status: 'ARCHIVED' }).success).toBe(false);
  });
});
