import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { useCan } from './use-can';

vi.mock('@/lib/api/client', () => ({
  apiClient: {
    GET: vi.fn().mockResolvedValue({ data: [
      { resource: 'graphWrite', action: 'write', caseId: 'case-1' }
    ] }),
  },
}));

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual as any,
    useQuery: () => ({ data: [
      { resource: 'graphWrite', action: 'write', caseId: 'case-1' }
    ] }),
  };
});

describe('useCan', () => {
  it('returns true when permission exists', () => {
    const { result } = renderHook(() => useCan('graphWrite', 'write', 'case-1'));
    expect(result.current).toBe(true);
  });
  
  it('returns false when permission does not exist', () => {
    const { result } = renderHook(() => useCan('graphWrite', 'read', 'case-2'));
    expect(result.current).toBe(false);
  });
});
