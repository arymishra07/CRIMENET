/** The open case that a new computer gets with --samples: its files are untouched, and it is loaded once. */
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const FOLDER = path.join(import.meta.dir, '../scripts/dev/open-case');
const names = readdirSync(path.join(FOLDER, 'files')).sort();

/** A stand-in for the server: writes down what it was given. */
let cases: Array<{ id: string; firNumber: string }> = [];
let held: Array<{ id: string; originalFileName: string; importSummary: unknown }> = [];
let given: Array<{ name: string; kind: string; source: string }> = [];
let imports: unknown[] = [];
const standIn = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const answer = (data: unknown, status = 200) => Response.json({ data }, { status });
    if (pathname === '/api/auth/browser-check') return Response.json({ task: 'made-up', bits: 1, parts: 1 });
    if (pathname === '/api/auth/get-session') return Response.json({ user: { policeStationId: 'station' } });
    if (pathname === '/api/cases') return request.method === 'GET' ? answer(cases) : answer({ id: 'case-1' }, 201);
    if (pathname === '/api/evidence/cases/case-1') {
      if (request.method === 'GET') return answer({ items: held, firs: [] });
      const form = await request.formData();
      const file = form.get('file') as File;
      given.push({ name: file.name, kind: String(form.get('sourceType') ?? form.get('firAnswer')), source: JSON.parse(String(form.get('collection'))).source });
      return answer({ results: [{ evidenceFileId: file.name }] }, 201);
    }
    if (pathname.endsWith('/import/preview')) return answer({ profileMatch: { suggestedMapping: { caller: 'Calling Number' } }, dates: { order: 'DMY', question: null } });
    if (pathname.endsWith('/import/commit')) {
      imports.push(await request.json());
      return answer({ inserted: 1, errorRows: [] });
    }
    return answer({});
  },
});
afterAll(() => standIn.stop(true));
beforeEach(() => { cases = []; held = []; given = []; imports = []; });

async function load() {
  const run = Bun.spawn([process.execPath, 'scripts/dev/seed-open-case.ts', standIn.url.origin], { cwd: path.join(import.meta.dir, '..'), stdout: 'pipe', stderr: 'pipe' });
  const said = (await new Response(run.stdout).text()) + (await new Response(run.stderr).text());
  return { code: await run.exited, said };
}

describe('the open case as a sample', () => {
  it('holds every file byte for byte as listed', () => {
    const listed = readFileSync(path.join(FOLDER, 'SHA256SUMS'), 'utf8').trim().split(/\r?\n/).map((line) => line.split('  '));
    const found = names.map((name) => [createHash('sha256').update(readFileSync(path.join(FOLDER, 'files', name))).digest('hex'), name]);
    expect(found).toEqual(listed);
  });

  it('hands over every file with its device, no FIR among them, and imports the four tables as American', async () => {
    const { code, said } = await load();
    expect([code, said.includes('already there')]).toEqual([0, false]);
    expect(given.map(({ name }) => name)).toEqual(names);
    expect(new Set(given.map(({ source }) => source)).size).toBe(3);
    expect([...new Set(given.map(({ kind }) => kind))].sort()).toEqual(['CDR', 'NOT_FIR', 'PHOTO']);
    expect(imports).toEqual(Array(4).fill({ sourceType: 'CDR', country: 'US', mapping: { caller: 'Calling Number' }, dateOrder: 'DMY' }));
  });

  it('adds nothing when the case is complete', async () => {
    cases = [{ id: 'case-1', firNumber: 'NGDC-2012' }];
    held = names.map((name) => ({ id: name, originalFileName: name, importSummary: name.endsWith('.csv') ? { inserted: 1 } : null }));
    expect(await load()).toEqual({ code: 0, said: expect.stringContaining('already there') });
    expect([given, imports]).toEqual([[], []]);
  });

  it('goes on where a stopped run ended: the missing files, and the table that was handed over but not imported', async () => {
    cases = [{ id: 'case-1', firNumber: 'NGDC-2012' }];
    held = names.slice(0, 9).map((name) => ({ id: name, originalFileName: name, importSummary: name === 'carry-phone-calls.csv' ? { inserted: 1 } : null }));
    expect((await load()).code).toBe(0);
    expect(given.map(({ name }) => name)).toEqual(names.slice(9));
    expect(imports).toHaveLength(3);
  });
});
