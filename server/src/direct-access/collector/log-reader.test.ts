import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { appendFileSync, mkdtempSync, renameSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { LogReader, type Position } from './log-reader.js';

let folder: string;
const file = (name = 's3.log') => path.join(folder, name);
const reader = (position: Position | null = null) => new LogReader(folder, (name) => name.startsWith('s3.log'), 'TIME', position);
/** Everything new, and what was wrong with the log. */
async function all(log: LogReader): Promise<{ text: string; broken: string[] }> {
  const out = { text: '', broken: [] as string[] };
  for (let i = 0; i < 20; i++) {
    const added = await log.read();
    if (!added) return out;
    out.text += added.text;
    if (added.broken) out.broken.push(added.broken);
    await log.used(added, added.text.length);
    if (!added.more) return out;
  }
  throw new Error('does not end');
}

beforeEach(() => { folder = mkdtempSync(path.join(tmpdir(), 'crimenet-log-')); });
afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe('reading a log on and on', () => {
  it('gives each line once, also after the recorder was started again', async () => {
    writeFileSync(file(), 'one\ntwo\n');
    const first = reader();
    expect((await all(first)).text).toBe('one\ntwo\n');
    expect(await first.read()).toBeNull();
    appendFileSync(file(), 'three\n');
    expect(await all(reader(JSON.parse(JSON.stringify(first.position))))).toEqual({ text: 'three\n', broken: [] });
  });

  it('follows a log that was renamed, and reads its rest first', async () => {
    writeFileSync(file(), 'one\n');
    const log = reader();
    await all(log);
    appendFileSync(file(), 'last of the old\n');
    renameSync(file(), file('s3.log.1'));
    utimesSync(file('s3.log.1'), new Date(1_000_000), new Date(1_000_000));
    writeFileSync(file(), 'first of the new\n');
    expect(await all(log)).toEqual({ text: 'last of the old\nfirst of the new\n', broken: [] });
  });

  it('notices a log that got shorter', async () => {
    writeFileSync(file(), 'one\ntwo\nthree\n');
    const log = reader();
    await all(log);
    truncateSync(file(), 4);
    expect((await all(log)).broken).toEqual(['SHORTER']);
  });

  it('notices a log that was rewritten to the same length', async () => {
    writeFileSync(file(), 'one\nasha wrote\n');
    const log = reader();
    await all(log);
    writeFileSync(file(), 'one\nravi wrote\nmore\n');
    expect(await all(log)).toEqual({ text: 'one\nravi wrote\nmore\n', broken: ['REWRITTEN'] });
  });

  it('notices a log that is gone or was emptied, once, and again when another one appears', async () => {
    writeFileSync(file(), 'one\n');
    const log = reader();
    await all(log);
    truncateSync(file(), 0);
    expect((await all(log)).broken).toEqual(['GONE']);
    expect(await log.read()).toBeNull();
    writeFileSync(file(), 'a new one\n');
    expect(await all(log)).toEqual({ text: 'a new one\n', broken: ['GONE'] });
    expect(await log.read()).toBeNull();
  });

  it('waits for a log that is not there yet', async () => {
    expect(await reader().read()).toBeNull();
  });
});
