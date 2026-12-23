import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import * as crypto from 'crypto';
import { createWriteStream } from 'fs';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { ZipArchive } from 'archiver';
import { checkExportPackage } from '../src/case-export/export-package.service.js';
import { verdictOf } from '../src/routes/export-verify.routes.js';

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const spki = (publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const listed = (name: string, body: string) => ({ originalFileName: name, sha256Hash: sha256(body) });
const manifestFor = (...files: ReturnType<typeof listed>[]) => JSON.stringify({ version: '1.0', caseId: 'case-1', files }, null, 2);
const sign = (text: string) => crypto.sign(undefined, Buffer.from(text, 'utf-8'), privateKey).toString('base64');

let dir: string;
let count = 0;

async function zip(entries: [string, string][]): Promise<string> {
  const path = join(dir, `${++count}.zip`);
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const done = new Promise<void>((resolve, reject) => {
    const out = createWriteStream(path);
    out.on('close', () => resolve());
    out.on('error', reject);
    archive.pipe(out);
  });
  for (const [name, body] of entries) archive.append(body, { name });
  await archive.finalize();
  await done;
  return path;
}

function signed(manifest: string, files: [string, string][], signature = sign(manifest)) {
  return zip([['manifest.json', manifest], ['manifest.sig', signature], ['report.pdf', 'pdf'], ['anchor.json', '{}'], ...files]);
}

describe('export package check', () => {
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'export-check-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const manifest = manifestFor(listed('a.txt', 'alpha'), listed('b.txt', 'bravo'));
  const files: [string, string][] = [['evidence/a.txt', 'alpha'], ['evidence/b.txt', 'bravo']];

  it('accepts an untouched package', async () => {
    const check = await checkExportPackage(await signed(manifest, files), spki);
    expect(check.signature).toBe('valid');
    expect(check.files.map((f) => f.status)).toEqual(['match', 'match']);
    expect(check.unexpected).toEqual([]);
    expect(verdictOf(check, 'matches')).toBe('authentic');
  });

  it('names the altered, missing and added files', async () => {
    const path = await signed(manifest, [['evidence/a.txt', 'alphA'], ['evidence/extra.txt', 'x']]);
    const check = await checkExportPackage(path, spki);
    expect(check.files).toEqual([{ name: 'a.txt', status: 'altered' }, { name: 'b.txt', status: 'missing' }]);
    expect(check.unexpected).toEqual(['evidence/extra.txt']);
    expect(verdictOf(check, null)).toBe('tampered');
  });

  it('rejects a manifest rewritten to match altered files', async () => {
    const forged = manifestFor(listed('a.txt', 'changed'));
    const check = await checkExportPackage(await signed(forged, [['evidence/a.txt', 'changed']], sign(manifest)), spki);
    expect(check.signature).toBe('invalid');
    expect(verdictOf(check, null)).toBe('tampered');
  });

  it('does not call an unsigned package authentic', async () => {
    const check = await checkExportPackage(await zip([['manifest.json', manifest], ...files]), spki);
    expect(check.signature).toBe('missing');
    expect(verdictOf(check, 'matches')).toBe('unsigned');
  });

  it('fails a package the ledger recorded differently', async () => {
    const check = await checkExportPackage(await signed(manifest, files), spki);
    expect(verdictOf(check, 'differs')).toBe('tampered');
  });

  it('handles two files with the same name', async () => {
    const twins = manifestFor(listed('s.txt', 'one'), listed('s.txt', 'two'));
    const check = await checkExportPackage(await signed(twins, [['evidence/s.txt', 'two'], ['evidence/s.txt', 'one']]), spki);
    expect(check.files.map((f) => f.status)).toEqual(['match', 'match']);
  });

  it('looks in a package of version 2 for the copies and the comparisons, and not for files that were left out', async () => {
    const copyOf = (name: string, path: string, body: string) => ({ originalFileName: name, sha256Hash: sha256(`original of ${name}`), copy: { path, sha256: sha256(body) } });
    const second = JSON.stringify({
      version: '2.0', caseId: 'case-1', comparisons: { path: 'comparisons.json', sha256: sha256('{}') },
      files: [copyOf('a.pdf', 'evidence/a.pdf.txt', 'alpha'), { originalFileName: 'b.jpg', sha256Hash: sha256('b'), copy: null }],
    });
    const whole = await checkExportPackage(await signed(second, [['evidence/a.pdf.txt', 'alpha'], ['comparisons.json', '{}']]), spki);
    expect(whole).toMatchObject({ signature: 'valid', files: [{ name: 'a.pdf', status: 'match' }, { name: 'comparisons.json', status: 'match' }], unexpected: [] });
    const changed = await checkExportPackage(await signed(second, [['evidence/a.pdf.txt', 'alpha'], ['comparisons.json', '{"x":1}'], ['evidence/b.jpg', 'b']]), spki);
    expect(changed).toMatchObject({ files: [{ status: 'match' }, { status: 'altered' }], unexpected: ['evidence/b.jpg'] });
    expect(verdictOf(changed, null)).toBe('tampered');
  });

  it('reads packages whose results have the earlier form and the one with corrections alike', async () => {
    for (const results of ['{"version":"1","findings":[]}', '{"version":"2","findings":[{"corrections":[],"contests":[]}]}']) {
      const listing = JSON.stringify({ version: '2.0', caseId: 'case-1', comparisons: { path: 'comparisons.json', sha256: sha256(results) }, files: [] });
      expect(verdictOf(await checkExportPackage(await signed(listing, [['comparisons.json', results]]), spki), 'matches')).toBe('authentic');
    }
  });

  it('refuses a file that is not a ZIP, or has no manifest', async () => {
    const junk = join(dir, 'junk.zip');
    await writeFile(junk, 'not a zip');
    await expect(checkExportPackage(junk, spki)).rejects.toMatchObject({ statusCode: 400 });
    await expect(checkExportPackage(await zip([['evidence/a.txt', 'alpha']]), spki)).rejects.toMatchObject({ statusCode: 400 });
  });
});
