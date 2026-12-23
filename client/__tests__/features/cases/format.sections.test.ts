import { describe, expect, it } from 'vitest';
import { sectionName } from '@/features/cases/lib/format';

describe('sectionName', () => {
  it('writes a stored section code the way it is cited', () => {
    expect(sectionName('BNS_318')).toBe('BNS 318');
    expect(sectionName('IT_66C')).toBe('IT Act 66C');
    expect(sectionName('IPC_420')).toBe('IPC 420');
    expect(sectionName('303', 'BNS')).toBe('BNS 303');
  });
});
