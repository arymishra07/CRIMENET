import { expect, test, describe, mock } from 'bun:test';
import { importDatabase, newMemory } from '../../test/helpers/import-memory.js';
import { workingCopies } from '../../test/helpers/working-copies.js';

mock.module('../evidence/copies/working-copy.js', () => workingCopies(() => Buffer.from("aparty,bparty,date,time,dir\n9876543210,9123456780,15/04/2026,14:30:00,MO\n")));

const memory = newMemory({ sourceType: 'CDR' });
mock.module('../lib/db.js', () => ({ default: importDatabase(() => memory) }));

const { previewImport, commitImport } = await import('./import.service.js');

describe('import.service', () => {
  test('previewImport executes without writing', async () => {
    const res = await previewImport('ev-1');
    expect(res.stats.validRows).toBe(1);
    expect(res.stats.previewRows.length).toBe(1);
    expect(res.fileType).toBe('CDR');
    expect(memory.calls).toEqual([]);
    expect(memory.updates).toEqual([]);
  });

  test('commitImport executes successfully', async () => {
    const mapping = { aParty: 'aparty', bParty: 'bparty', callDate: 'date', callTime: 'time', direction: 'dir' };
    const res = await commitImport('ev-1', mapping, null, 'user-1');
    expect(res.inserted).toBe(1);
  });
});
