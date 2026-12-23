/**
 * Lists the licence of every installed package and stops at an unusual one that is not in the notes. Reads only what
 * the packages say about themselves, on this computer. No lawyer has looked at the notes; entries that start with
 * OWNER are open questions.
 *
 *   bun scripts/check-licences.ts server client ledger-service     packages in <folder>/node_modules
 *   docker run ... python - < scripts/python-licences.py > ner.json && bun scripts/check-licences.ts ner.json
 *
 * The notes are in scripts/licence-notes.json; a name that ends in * stands for all that begin with it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Package { name: string; version: string; licence: string }

/** Licences that ask for no more than keeping their text. */
const ALLOWED = new Set([
  '0BSD', 'Apache-2.0', 'Apache-2.0 WITH LLVM-exception', 'BlueOak-1.0.0', 'BSD-2-Clause', 'BSD-3-Clause', 'BSL-1.0', 'CC0-1.0', 'ISC', 'MIT', 'MIT-0', 'MIT-CMU',
  'PSF-2.0', 'Python-2.0', 'Unlicense', 'Zlib',
]);
/** Names used before there were short ones, as Python packages still write them. */
const SPELLINGS: Record<string, string> = {
  'apache 2.0': 'Apache-2.0', 'apache license 2.0': 'Apache-2.0', 'apache software license': 'Apache-2.0', 'apache license, version 2.0': 'Apache-2.0',
  'bsd license': 'BSD-3-Clause', bsd: 'BSD-3-Clause', 'mit license': 'MIT', 'isc license iscl': 'ISC', 'apache 2.0 license': 'Apache-2.0', 'python software foundation license': 'PSF-2.0', psfl: 'PSF-2.0',
};

/** `A OR B` is fine when one is; `A AND B` only when both are. */
export function isAllowed(licence: string): boolean {
  const parts = licence.replace(/[()]/g, '').trim().split(/\s+OR\s+/);
  return parts.some((part) => part.split(/\s+AND\s+/).every((one) => ALLOWED.has(SPELLINGS[one.trim().toLowerCase()] ?? one.trim())));
}

export function noteFor(name: string, notes: Record<string, string>): string | undefined {
  const entry = Object.keys(notes).find((key) => key === name || (key.endsWith('*') && name.startsWith(key.slice(0, -1))));
  return entry && notes[entry];
}

function installed(folder: string): Package[] {
  const found: Package[] = [];
  const visit = (modules: string) => {
    if (!existsSync(modules)) return;
    for (const entry of readdirSync(modules)) {
      if (entry.startsWith('.')) continue;
      const names = entry.startsWith('@') ? readdirSync(join(modules, entry)).map((name) => join(entry, name)) : [entry];
      for (const name of names) {
        const file = join(modules, name, 'package.json');
        if (existsSync(file)) {
          const { name: called, version, license, licenses } = JSON.parse(readFileSync(file, 'utf8'));
          const said = license ?? licenses;
          const licence = [said].flat().map((one) => (typeof one === 'string' ? one : one?.type)).filter(Boolean).join(' OR ');
          found.push({ name: called, version, licence });
        }
        visit(join(modules, name, 'node_modules'));
      }
    }
  };
  visit(join(folder, 'node_modules'));
  return found;
}

if (import.meta.main) {
  const notes: Record<string, string> = JSON.parse(readFileSync(join(import.meta.dir, 'licence-notes.json'), 'utf8'));
  let unknown = 0;
  for (const source of process.argv.slice(2)) {
    const packages: Package[] = source.endsWith('.json') ? JSON.parse(readFileSync(source, 'utf8')) : installed(source);
    if (packages.length === 0) {
      console.error(`${source}: no packages found. Install them first.`);
      process.exit(1);
    }
    const unique = [...new Map(packages.map((one) => [`${one.name}@${one.version}`, one])).values()];
    const others = unique.filter(({ licence }) => !isAllowed(licence));
    console.log(`${source}: ${unique.length} packages, ${others.length} with a licence outside the usual ones`);
    for (const { name, version, licence } of others.sort((a, b) => a.name.localeCompare(b.name))) {
      const note = noteFor(name, notes);
      if (!note) unknown++;
      console.log(`  ${name}@${version}  ${licence || 'no licence given'}  ${note ? `(${note})` : 'NOT IN THE NOTES'}`);
    }
  }
  if (unknown > 0) {
    console.error(`\n${unknown} not in the notes. Read the licence, then add the package with a reason to scripts/licence-notes.json, or do not use it.`);
    process.exit(1);
  }
}
