/** Opens a finished package and everything inside it, the way somebody looking for a hidden name would. */
import { PassThrough } from 'node:stream';
import { inflateSync } from 'node:zlib';
import { ZipArchive } from 'archiver';
import * as yauzl from 'yauzl';

export async function zipOf(entries: Array<[name: string, content: string | Buffer]>): Promise<Buffer> {
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const out = new PassThrough();
  archive.pipe(out);
  for (const [name, content] of entries) archive.append(content, { name });
  const done = archive.finalize();
  const chunks: Buffer[] = [];
  for await (const chunk of out) chunks.push(chunk as Buffer);
  await done;
  return Buffer.concat(chunks);
}

export async function unzip(zip: Buffer): Promise<Map<string, Buffer>> {
  const found = new Map<string, Buffer>();
  const opened = await yauzl.fromBufferPromise(zip);
  for await (const entry of opened.eachEntry()) {
    const chunks: Buffer[] = [];
    for await (const chunk of await opened.openReadStreamPromise(entry)) chunks.push(chunk as Buffer);
    found.set(entry.fileName, Buffer.concat(chunks));
  }
  return found;
}

/** The text drawn by a PDF, its packed parts, and its properties. */
function insidePdf(bytes: Buffer): string[] {
  const raw = bytes.toString('latin1');
  const parts = [raw];
  for (const match of raw.matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length;
    try {
      parts.push(inflateSync(bytes.subarray(start, raw.indexOf('endstream', start))).toString('latin1'));
    } catch {
      // Not a packed part.
    }
  }
  const drawn = parts.map((part) => part.replace(/\[(.*?)\]\s*TJ/g, (_all, inner: string) =>
    [...inner.matchAll(/<([0-9a-f]+)>/gi)].map(([, hex]) => Buffer.from(hex!, 'hex').toString('latin1')).join('')));
  return [...parts, ...drawn];
}

/** Every reading of some bytes: as text in several encodings, and what is packed inside them. */
export async function readingsOf(bytes: Buffer): Promise<string[]> {
  const plain = [bytes.toString('utf8'), bytes.toString('latin1'), bytes.toString('utf16le')];
  if (bytes.subarray(0, 2).toString() === 'PK') {
    const inside = await Promise.all([...(await unzip(bytes))].map(async ([name, content]) => [name, ...(await readingsOf(content))]));
    return [...plain, ...inside.flat()];
  }
  return bytes.subarray(0, 4).toString() === '%PDF' ? [...plain, ...insidePdf(bytes)] : plain;
}

/** The secrets that can be found in `bytes`, whatever the letter case and whatever stands between the letters. */
export async function secretsIn(bytes: Buffer, secrets: string[]): Promise<string[]> {
  const squash = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  const readings = (await readingsOf(bytes)).map(squash);
  return secrets.filter((secret) => readings.some((reading) => reading.includes(squash(secret))));
}
