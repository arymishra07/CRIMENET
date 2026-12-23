/** A long call list must not stop the server: others are answered while it is read, and it is written in slices. */
import { expect, mock, test } from 'bun:test';
import { importDatabase, newMemory } from '../../test/helpers/import-memory.js';
import { workingCopies } from '../../test/helpers/working-copies.js';

const ROWS = 60_000;
const two = (value: number) => String(value % 60).padStart(2, '0');
const LIST = Buffer.from(['Calling No,Called No,Date,Time,Duration,Call Type',
  ...Array.from({ length: ROWS }, (_, i) => `98${String(10_000_000 + i % 5000)},9811111111,${two(i % 28 + 1)}/04/2024,${two(i % 24)}:${two(i)}:${two(i * 7)},${i},VOICE`)].join('\n'));

const memory = newMemory({ sourceType: 'CDR' });
const database = importDatabase(() => memory);
const slices: number[] = [];
let phoneRequests = 0;
mock.module('../evidence/copies/working-copy.js', () => workingCopies(() => LIST));
mock.module('../lib/db.js', () => ({ default: {
  ...database,
  phone: { ...database.phone, createMany: async (args: never) => (phoneRequests++, database.phone.createMany(args)) },
  callRecord: { createMany: async ({ data }: { data: unknown[] }) => (slices.push(data.length), { count: data.length }) },
} }));
mock.module('../entity-resolution/known-owners.service.js', () => ({ linkKnownOwners: async () => {} }));
mock.module('../entity-resolution/suggest-matches.service.js', () => ({ suggestMatches: async () => {} }));
const { commitImport, previewImport } = await import('./import.service.js');

/** The longest time in which nobody else had a turn. */
async function longestWait(work: () => Promise<unknown>): Promise<number> {
  let last = performance.now();
  let longest = 0;
  const look = () => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  };
  const timer = setInterval(look, 5);
  await work();
  look();
  clearInterval(timer);
  return longest;
}

test('the preview looks at the first part only, and says so', async () => {
  let seen: Awaited<ReturnType<typeof previewImport>> | undefined;
  expect(await longestWait(async () => { seen = await previewImport('ev'); })).toBeLessThan(1500);
  expect(seen!.table).toMatchObject({ complete: false, sheets: [{ rows: ROWS + 1 }] });
  expect(seen!.stats.totalRows).toBe(2000);
});

test('the import lets others in, and holds one slice of rows at a time', async () => {
  expect(await longestWait(() => commitImport('ev', undefined, null, 'u'))).toBeLessThan(1500);
  expect(memory.file.importSummary).toMatchObject({ inserted: ROWS, refusedRows: 0 });
  expect([Math.max(...slices), slices.length]).toEqual([5000, ROWS / 5000]);
  // Not one request for each of the 5,001 numbers.
  expect(phoneRequests).toBeLessThan(30);
}, 60_000);
