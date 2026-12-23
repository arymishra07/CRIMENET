/**
 * Counts how often a handwriting model read a field of the open set rightly: on each page the reading it is surest of is
 * taken for each field. Below the limit of that field it stays open. The limits are chosen on validation pages, with
 * `--choose`, and only used on the others. Counts only; the pages name real people. See docs/implementation/M35.md.
 *
 *   bun scripts/handwritten/score-handwriting.ts <folder> <labels.json> <readings label> <limits.json> <part> [<part> ...] [--choose]
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIELDS, isRight, readJson, truthsOf, type Field, type Label } from './truth.js';

interface Reading { id: number; field: Field; text: string; sure: number; found?: number }
type Limits = Record<Field, number>;

/** Of ten values shown, nine and a half have to be right. A field that never gets there is not shown at all. */
const WANTED = 0.95;
const NEVER = 2;

const args = process.argv.slice(2).filter((arg) => arg !== '--choose');
const [folder, labelsPath, label, limitsPath, ...parts] = args as [string, string, string, string, ...string[]];
const split = readJson<Record<string, number[]>>(join(folder, 'split.json'));
const truths = truthsOf(readJson<Label[]>(labelsPath));
const readings = readJson<Reading[]>(join(folder, 'handwriting', `${label}.json`));

/** What cannot be a year or a list of sections is not offered as one. */
const possible = ({ field, text }: Reading): boolean =>
  text !== '' && (field === 'year' ? /^20\d\d$/.test(text) : field === 'actsAndSections' ? /\d/.test(text) : !/\d/.test(text));

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
const learned = new Set(split.train!.flatMap((id) => FIELDS.flatMap((field) => truths.get(id)![field].map((text) => `${field} ${plain(text)}`))));

const distance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
};

interface Told { sure: number; right: boolean; share: number; /** This very value was among those the model learned from. */ learned: boolean }
/** One entry for every page that has the field; null when nothing was read there. */
function toldOn(part: string): Record<Field, Array<Told | null>> {
  const told = { policeStation: [], year: [], actsAndSections: [], informant: [] } as Record<Field, Array<Told | null>>;
  const own = new Map<string, Reading[]>();
  for (const reading of readings) own.set(`${reading.id} ${reading.field}`, [...(own.get(`${reading.id} ${reading.field}`) ?? []), reading]);
  for (const id of split[part]!) {
    for (const field of FIELDS) {
      const known = truths.get(id)![field];
      if (!known.length) continue;
      const best = (own.get(`${id} ${field}`) ?? []).filter(possible).sort((a, b) => b.sure - a.sure)[0];
      const [text, ...true_] = [best?.text ?? '', ...known].map(plain) as [string, ...string[]];
      told[field].push(best ? { sure: best.sure, right: isRight(field, best.text, known), learned: known.some((one) => learned.has(`${field} ${plain(one)}`)), share: Math.min(...true_.map((one) => distance(text, one) / Math.max(1, one.length))) } : null);
    }
  }
  return told;
}

function limitFor(told: Array<Told | null>): number {
  const read = told.filter((one) => one !== null).sort((a, b) => b.sure - a.sure);
  let right = 0, limit = NEVER;
  read.forEach((one, i) => {
    right += one.right ? 1 : 0;
    if (right / (i + 1) >= WANTED && read[i + 1]?.sure !== one.sure) limit = one.sure;
  });
  return limit;
}

for (const part of parts) {
  const told = toldOn(part);
  if (process.argv.includes('--choose')) {
    writeFileSync(limitsPath, JSON.stringify(Object.fromEntries(FIELDS.map((field) => [field, limitFor(told[field])]))));
  }
  const limits = readJson<Limits>(limitsPath);
  console.log(`${label}, ${part}: of the pages that have the field`);
  console.table(Object.fromEntries(FIELDS.map((field) => {
    const all = told[field], read = all.filter((one) => one !== null), shown = read.filter(({ sure }) => sure >= limits[field]);
    const right = (list: Told[]) => list.filter((one) => one.right).length;
    return [field, {
      pages: all.length, 'all shown: right': right(read), 'all shown: wrong': read.length - right(read), 'nothing read': all.length - read.length,
      'value not in training: right': `${right(read.filter((one) => !one.learned))} of ${read.filter((one) => !one.learned).length}`,
      'letters wrong': `${(100 * read.reduce((sum, one) => sum + one.share, 0) / Math.max(1, read.length)).toFixed(0)} %`,
      limit: limits[field] === NEVER ? 'never' : limits[field], 'with limit: right': right(shown), 'with limit: wrong': shown.length - right(shown), 'with limit: open': all.length - shown.length,
    }];
  })));
}
