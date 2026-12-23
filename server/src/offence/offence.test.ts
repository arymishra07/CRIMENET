import { describe, it, expect, mock } from 'bun:test';
import { searchOffences } from './offence.service.js';
import prisma from '../lib/db.js';

describe('Offence Catalogue', () => {
  it('searches offences successfully', async () => {
    prisma.offenceSection.findMany = mock(async () => [
      { code: 'BNS_318', title: 'Cheating' }
    ]) as any;

    const results = await searchOffences({ query: 'cheat' });
    expect(results.length).toBe(1);
    expect(results[0]!.title).toBe('Cheating');
  });
});
