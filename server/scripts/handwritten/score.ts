/**
 * Puts what the document service read from the open set of reports through the server's own rules and counts, for each
 * field, what an officer would be shown: right, wrong (shown as read and not true) or open. Counts only; the pages name
 * real people. See docs/implementation/M35.md.
 *
 *   bun scripts/handwritten/score.ts <folder> <labels.json> <label> <part> [<part> ...]
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { textCheckOf } from '../../src/evidence/text-check.js';
import { linesOf } from '../../src/finance/page-layout.js';
import { fieldsOnPicture } from '../../src/parsers/image/chunk-image.js';
import { compareReadings } from '../../src/parsers/pdf/compare-readings.js';
import { hasComplaintTitle } from '../../src/parsers/pdf/complaint-title.js';
import { isFirForm } from '../../src/parsers/pdf/fir-form.js';
import { FIELDS, isRight, readJson, truthsOf, type Field, type Label } from './truth.js';

const [folder, labelsPath, label, ...parts] = process.argv.slice(2) as [string, string, string, ...string[]];
const split = readJson<Record<string, number[]>>(join(folder, 'split.json'));
const truths = truthsOf(readJson<Label[]>(labelsPath));

type Outcome = 'right' | 'wrong' | 'open' | 'noTruth';
const none = () => Object.fromEntries(FIELDS.map((field) => [field, { right: 0, wrong: 0, open: 0, noTruth: 0 }])) as Record<Field, Record<Outcome, number>>;

/** What `evidence/fir-check.ts` decides from the stored text of a picture. */
function recognised(page: any): 'form' | 'title' | null {
  const text: string = page.text?.trim() ?? '';
  if (isFirForm([text, page.words.map((word: { text: string }) => word.text).join(' ')].join('\n'))) return 'form';
  const placed = linesOf({ page: 1, width: 0, height: 0, rotation: 0, words: page.words }).map((line) => line.map((cell) => cell.text).join(' '));
  return hasComplaintTitle(text.split('\n')) || hasComplaintTitle(placed) ? 'title' : null;
}

for (const part of parts) {
  const draft = none(), stored = none();
  const seen = { notRead: 0, pages: 0, form: 0, title: 0, missed: 0, unreadable: 0, refused: 0 };
  let seconds = 0;
  for (const id of split[part]!) {
    const path = join(folder, 'read', label, `${id}.json`);
    if (!existsSync(path)) { seen.notRead += 1; continue; }
    const answer = readJson<any>(path);
    seen.pages += 1;
    seconds += answer.seconds;
    const truth = truths.get(id)!;
    const page = answer.page;
    if (!page) seen.refused += 1;
    else if (!page.pictureReading) seen.unreadable += 1;
    const as = page ? recognised(page) : null;
    seen[as ?? 'missed'] += 1;

    const check = page && compareReadings([{ page: 1, file: page.fileReading, picture: page.pictureReading, notCompared: page.notCompared, turned: page.turned }])[0]!;
    const offered = check ? textCheckOf([{ page: 1, check }], null).fir?.fields ?? [] : [];
    const fields = page ? fieldsOnPicture(page.text?.trim() ?? '').recognizedFields : {};
    const count = (into: typeof draft, field: Field, value: string | null | undefined) => {
      const known = truth[field];
      into[field][!known.length ? 'noTruth' : !value ? 'open' : isRight(field, value, known) ? 'right' : 'wrong'] += 1;
    };
    for (const field of FIELDS) {
      const found = offered.find(({ name }) => name === field);
      count(draft, field, found?.uncertain ? null : found?.value);
      count(stored, field, fields[field]?.value);
    }
  }
  console.log(JSON.stringify({ label, part, ...seen, secondsEach: Number((seconds / seen.pages).toFixed(1)) }));
  console.log('  offered for a new case'); console.table(draft);
  console.log('  kept with the text    '); console.table(stored);
}
