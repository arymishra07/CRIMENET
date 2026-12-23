import { createHash } from 'node:crypto';

/** Names used inside an export package: no folders taken from an uploaded name, never the same twice. */
export function packagedNames(originals: string[]): string[] {
  const used = new Set<string>();
  return originals.map((original) => {
    const flat = original.replace(/[\u0000-\u001f/\\]/g, '_').trim();
    const safe = flat === '' || flat === '.' || flat === '..' ? 'file' : flat;
    let name = safe;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${n}-${safe}`;
    used.add(name.toLowerCase());
    return name;
  });
}

export const sha256OfText = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
