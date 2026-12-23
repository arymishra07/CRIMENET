import { describe, expect, it, mock } from 'bun:test';

let files: object[] = [];
mock.module('../lib/db.js', () => ({ default: { evidenceFile: { findMany: async () => files }, tripwire: { findMany: async () => [] } } }));
const { planFiles } = await import('../case-export/package-plan.js');
const { assertMayOpen, mayOpen, SCAN_FIELDS } = await import('./scan-state.js');

const clean = { scanStatus: 'CLEAN', processingStatus: 'COMPLETED', processingError: null };

describe('a file that was changed outside the application', () => {
  it('is locked, whatever the virus scan said, and says why', () => {
    const file = { ...clean, changedOutsideAt: new Date() };
    expect(mayOpen({ ...clean, changedOutsideAt: null })).toBe(true);
    expect(mayOpen(file)).toBe(false);
    expect(() => assertMayOpen(file)).toThrow('changed outside the application');
    expect(() => assertMayOpen({ ...file, processingStatus: 'QUARANTINED' })).toThrow('virus scanner');
  });

  it('is asked about wherever a file is opened', () => {
    expect(SCAN_FIELDS).toHaveProperty('changedOutsideAt', true);
  });

  it('stops an export, which names it with the right reason', async () => {
    files = [{ id: 'a', originalFileName: 'a.pdf', ...clean, changedOutsideAt: new Date() }];
    const plan = () => planFiles('c1', null, { people: [] } as never, String);
    await expect(plan()).rejects.toThrow('a.pdf was changed outside the application');
    files.push({ id: 'b', originalFileName: 'b.pdf', ...clean, scanStatus: 'QUARANTINED', processingStatus: 'QUARANTINED', changedOutsideAt: null });
    await expect(plan()).rejects.toThrow(/a\.pdf was changed outside the application.*b\.pdf did not pass a virus scan/);
  });
});
