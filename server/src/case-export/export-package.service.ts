/**
 * Checks an export package as it was handed over: the manifest's signature, and every evidence
 * file inside it against the hash the signed manifest records.
 */
import * as crypto from 'crypto';
import * as yauzl from 'yauzl';
import { verifyExportSignature } from './export-verify.service.js';
import { AppError } from '../types/app-error.js';

const MAX_ENTRIES = 5000;
const MAX_UNPACKED_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_TEXT_BYTES = 10 * 1024 * 1024;
/** Written by the export itself and not listed among the evidence files. */
const UNSIGNED_EXTRAS = new Set(['report.pdf', 'anchor.json']);

export type FileStatus = 'match' | 'altered' | 'missing';

export interface PackageCheck {
  signature: 'valid' | 'invalid' | 'missing';
  manifestHash: string;
  caseId: string;
  files: { name: string; status: FileStatus }[];
  unexpected: string[];
}

/** What both versions of the manifest have in common, as far as it is needed here. */
interface AnyManifest {
  caseId: string;
  files: Array<{ originalFileName: string; sha256Hash: string; packagedAs?: string; copy?: { path: string; sha256: string } | null }>;
  comparisons?: { path: string; sha256: string };
}

const badPackage = (why: string) => AppError.badRequest(400, `This is not a readable export package: ${why}.`);

interface Unpacked {
  texts: Map<string, Buffer>;
  hashes: { name: string; sha256: string }[];
}

async function unpack(zipPath: string): Promise<Unpacked> {
  const texts = new Map<string, Buffer>();
  const hashes: Unpacked['hashes'] = [];
  const zip = await yauzl.openPromise(zipPath, { autoClose: false });
  try {
    if (zip.entryCount > MAX_ENTRIES) throw badPackage('it has too many entries');
    let unpacked = 0;
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      if (name.endsWith('/')) continue;
      unpacked += entry.uncompressedSize;
      if (unpacked > MAX_UNPACKED_BYTES) throw badPackage('it unpacks to more than 2 GB');

      const isText = name === 'manifest.json' || name === 'manifest.sig';
      if (isText && texts.has(name)) throw badPackage(`it holds ${name} twice`);
      if (isText && entry.uncompressedSize > MAX_TEXT_BYTES) throw badPackage(`${name} is too large`);

      const stream = await zip.openReadStreamPromise(entry);
      const hash = crypto.createHash('sha256');
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        hash.update(chunk as Buffer);
        if (isText) chunks.push(chunk as Buffer);
      }
      if (isText) texts.set(name, Buffer.concat(chunks));
      else if (!UNSIGNED_EXTRAS.has(name)) hashes.push({ name, sha256: hash.digest('hex') });
    }
  } finally {
    zip.close();
  }
  return { texts, hashes };
}

function parseManifest(raw: Buffer): AnyManifest {
  let manifest: AnyManifest;
  try {
    manifest = JSON.parse(raw.toString('utf-8')) as AnyManifest;
  } catch {
    throw badPackage('manifest.json is not valid JSON');
  }
  const listed = manifest?.files;
  const names = (entry: unknown): boolean => typeof (entry as { path?: unknown })?.path === 'string' && typeof (entry as { sha256?: unknown }).sha256 === 'string';
  const wellFormed = Array.isArray(listed) && listed.every((f) => typeof f?.originalFileName === 'string' && typeof f?.sha256Hash === 'string' && (!f.copy || names(f.copy)))
    && (!manifest.comparisons || names(manifest.comparisons));
  if (!wellFormed || typeof manifest.caseId !== 'string') throw badPackage('manifest.json does not list its files');
  return manifest;
}

/** Exact matches are claimed first, so two files sharing a name cannot borrow each other's result. */
function compare(manifest: AnyManifest, found: Unpacked['hashes']) {
  const remaining = [...found];
  const take = (test: (f: Unpacked['hashes'][number]) => boolean) => {
    const index = remaining.findIndex(test);
    return index >= 0 ? remaining.splice(index, 1)[0] : undefined;
  };
  // Version 2 lists copies, and files that were left out: those are not looked for. Version 1 held the originals.
  const listed = manifest.files.flatMap(({ originalFileName: name, packagedAs, sha256Hash, copy }) => {
    if (copy === undefined) return [{ name, path: `evidence/${packagedAs ?? name}`, sha256: sha256Hash.toLowerCase() }];
    return copy ? [{ name, path: copy.path, sha256: copy.sha256 }] : [];
  });
  if (manifest.comparisons) listed.push({ ...manifest.comparisons, name: manifest.comparisons.path });
  const matched = listed.map((f) => take((e) => e.name === f.path && e.sha256 === f.sha256) !== undefined);
  const files = listed.map((f, i): PackageCheck['files'][number] => {
    if (matched[i]) return { name: f.name, status: 'match' };
    return { name: f.name, status: take((e) => e.name === f.path) ? 'altered' : 'missing' };
  });
  return { files, unexpected: remaining.map((e) => e.name) };
}

export async function checkExportPackage(zipPath: string, publicKeyBase64: string): Promise<PackageCheck> {
  let unpacked: Unpacked;
  try {
    unpacked = await unpack(zipPath);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw badPackage('the ZIP could not be opened');
  }

  const raw = unpacked.texts.get('manifest.json');
  if (!raw) throw badPackage('it has no manifest.json');
  const manifest = parseManifest(raw);
  const signatureText = unpacked.texts.get('manifest.sig')?.toString('utf-8').trim();

  let signature: PackageCheck['signature'] = 'missing';
  if (signatureText) {
    const valid = await verifyExportSignature(raw.toString('utf-8'), signatureText, publicKeyBase64);
    signature = valid ? 'valid' : 'invalid';
  }

  return {
    signature,
    manifestHash: crypto.createHash('sha256').update(raw).digest('hex'),
    caseId: manifest.caseId,
    ...compare(manifest, unpacked.hashes),
  };
}
