/** The labels of the open set as true values, and when a reading counts as right. See docs/implementation/M35.md. */
import { readFileSync } from 'node:fs';

export const FIELDS = ['policeStation', 'year', 'actsAndSections', 'informant'] as const;
export type Field = (typeof FIELDS)[number];
export interface Label { image_id: number; image_name: string; category_id: number; text: string; bbox: [number, number, number, number] }

export const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

/** Every box of a page counts: a field can be written in more than one place. */
export function truthsOf(labels: Label[]): Map<number, Record<Field, string[]>> {
  const pages = new Map<number, Record<Field, string[]>>();
  for (const { image_id, category_id, text } of labels) {
    const page = pages.get(image_id) ?? { policeStation: [], year: [], actsAndSections: [], informant: [] };
    page[FIELDS[category_id]!].push(text);
    pages.set(image_id, page);
  }
  return pages;
}

const letters = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
/** Section numbers with their letter: "498(A)/34 IPC" and "498A, 34 I.P.C." are the same. Order does not count. */
export const sectionsIn = (text: string): string[] =>
  [...new Set((text.normalize('NFKC').toUpperCase().match(/\d+(?:\s*\(?[A-Z]{1,2}\)?(?![A-Z.]))?/g) ?? []).map((part) => part.replace(/[^A-Z0-9]/g, '')))].sort();

export function isRight(field: Field, value: string, truths: string[]): boolean {
  if (field === 'year') return truths.some((truth) => truth.trim() === value.trim());
  if (field === 'policeStation') {
    const own = (text: string) => letters(text.replace(/\bpolice\s+station\b|\bp\.?\s?s\.?(?=\s|$)/gi, ' '));
    return truths.some((truth) => own(truth) === own(value));
  }
  if (field === 'informant') return truths.some((truth) => letters(truth) === letters(value));
  // The sections of one box, or of all boxes together.
  const read = sectionsIn(value).join(' ');
  return read !== '' && [...truths, truths.join(' ')].some((truth) => sectionsIn(truth).join(' ') === read);
}
