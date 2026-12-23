import { describe, expect, it } from 'bun:test';
import { stripHonorifics } from './entity-resolution.service.js';

describe('titles in front of a name', () => {
  it('are removed together with their full stop, so both spellings are one person', () => {
    for (const written of ['Mr. Ravi Kumar', 'Mr Ravi Kumar', 'shri. Ravi Kumar', 'Dr. Ravi Kumar S/o Ram Kumar']) {
      expect(stripHonorifics(written)).toBe('Ravi Kumar');
    }
  });

  it('are not mistaken for the start of a name', () => {
    expect(stripHonorifics('Msuya Drake')).toBe('Msuya Drake');
  });
});
