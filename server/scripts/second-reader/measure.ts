/**
 * Compares today's reading of invented papers with the same reading beside the second reader. The papers are those of
 * the benchmark (M17), drawn anew by its own programs. Started by scripts/second-reader-measure.sh, step by step:
 *
 *   bun measure.ts choose <folder> [papers]   which papers are read
 *   bun measure.ts places <folder>            which fields of the police reports have to be cut out
 *   bun measure.ts ask <folder> --stand-in | --paid-run-approved [--limit-usd 3]     the key comes on standard input
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FirFieldName } from '../../src/parsers/pdf/fir-critical.js';
import type { Rect } from '../../src/parsers/pdf/placed-text.js';
import { readManifest, type Wanted } from '../benchmark/cases.js';
import type { DrawnTruth } from '../benchmark/draw.js';
import type { Mark } from './score.js';

const [step, folder, ...flags] = process.argv.slice(2) as [string, string, ...string[]];
const load = <T>(name: string): T => JSON.parse(readFileSync(join(folder, name), 'utf8')) as T;
const save = (name: string, value: unknown) => writeFileSync(join(folder, name), JSON.stringify(value, null, 1));

interface Job { id: string; op: 'analyze'; file: string; part: string }
interface FirPlace { report: string; paper: string; file: string; page: number; field: FirFieldName; rect: Rect; cut: string; today: string | null }

/** How the reports are made worse. Each also differs from the text the benchmark reads. */
const SCANS = {
  fair: { dpi: 130, blur: 0.6, noise: 12, turned: 0.6 }, tired: { dpi: 120, blur: 0.65, noise: 15, turned: -0.8 },
  worn: { dpi: 112, blur: 0.7, noise: 18, turned: 1 }, poor: { dpi: 100, blur: 0.8, noise: 22, turned: -1.2 },
};
const REPORTS = ['fir-other-values', 'fir-time-open', 'text-fir'];
const reportOf = (id: string) => REPORTS.find((name) => id === name || id.endsWith(`-scan-${name}`));

/** What is printed on each report, from the benchmark's own list. The picture of `text-fir` shows another number than its text. */
function printedOn(report: string): Partial<Record<string, Wanted>> {
  const found = readManifest().cases.filter(({ input }) => 'fir' in input && input.fir === report);
  return { ...Object.assign({}, ...found.map((one) => one.expect)), ...(report === 'text-fir' && { firNumber: '0042' }) };
}

function choose(most: number) {
  const drawn = load<Job[]>('jobs-drawn.json');
  const { papers } = load<DrawnTruth>('truth.json');
  const families = new Map<string, Job[]>();
  for (const job of drawn) if (papers[job.id]) families.set(papers[job.id]!.family, [...(families.get(papers[job.id]!.family) ?? []), job]);
  // One of each family in turn, so that a small number still shows different kinds of papers.
  const bills = Array.from({ length: drawn.length }, (_, i) => [...families.values()].flatMap((jobs) => (jobs[i] ? [jobs[i]!] : []))).flat();
  const scans = Object.entries(SCANS).flatMap(([how, values]) => REPORTS.map((of) => ({ of, how: values, id: `${how}-scan-${of}`, file: `${how}-scan-${of}.pdf` })));
  const reports: Job[] = [{ id: 'text-fir', op: 'analyze', file: 'text-fir.pdf', part: 'files' }, ...scans.map(({ id, file }) => ({ id, op: 'analyze' as const, file, part: 'files' }))];
  const mixed: Job[] = [];
  while (bills.length + reports.length > 0) mixed.push(...bills.splice(0, 3), ...reports.splice(0, 1));
  const chosen = mixed.slice(0, most).map((job) => ({ ...job, part: 'files' }));
  renameSync(join(folder, 'jobs-drawn.json'), join(folder, 'drawn.json'));
  save('jobs-chosen.json', chosen);
  save('scans.json', scans.filter(({ id }) => chosen.some((job) => job.id === id)));
  console.log(`${chosen.length} papers chosen, ${chosen.filter(({ id }) => reportOf(id)).length} of them police reports`);
}

async function readings() {
  const { compareReadings } = await import('../../src/parsers/pdf/compare-readings.js');
  const { answers } = load<{ answers: Record<string, any> }>('answers-current.json');
  return load<Job[]>('jobs-chosen.json').map((job) => {
    const answer = answers[job.id];
    const pages: any[] = answer?.status === 200 ? answer.body.pages : [];
    const compared = pages.filter((page) => page.fileReading);
    const checks = compareReadings(compared.map((page) => ({ page: page.pageNumber, file: page.fileReading, picture: page.pictureReading, notCompared: page.notCompared, ...(page.pageClass !== 'text' && { fromPicture: true }) })));
    return { ...job, refused: answer?.status !== 200, total: answer?.body.totalPages as number, pages, checks: checks.map((check, i) => ({ ...check, page: compared[i].pageNumber as number })) };
  });
}

async function places() {
  const { placeToShow } = await import('../../src/second-reader/fir-fields.js');
  const wanted: FirPlace[] = [];
  const without: string[] = [];
  for (const { id, file, checks } of await readings()) {
    const report = reportOf(id);
    if (!report) continue;
    if (!checks.some(({ isFir }) => isFir)) without.push(id);
    const printed = printedOn(report);
    for (const { page, values } of checks) {
      for (const { field, status, unclear, file: inText, picture, rect } of values) {
        // As second-reader/fir-fields.ts chooses them, and only where it is known what is printed.
        if (!field || !rect || !['different', 'file_only', 'picture_only'].includes(status) || printed[field] === undefined || printed[field] === null) continue;
        wanted.push({ report, paper: id, file, page, field, rect: placeToShow({ field, file: inText, picture, rect }), cut: `${id}-${page}-${field}`, today: status === 'different' || unclear ? null : inText ?? picture });
      }
    }
  }
  save('places.json', wanted);
  console.log(`${wanted.length} unclear fields to cut out${without.length ? `. Not known as a police report, so that the product offers nothing there: ${without.join(', ')}` : ''}`);
}

const usd = (nano: bigint) => Number(nano) / 1e9;
interface Asked { paper: string; page: number; what: string; ms: number; usd: number; error: string | null; dropped: number }

async function ask() {
  const paid = flags.includes('--paid-run-approved');
  if (paid === flags.includes('--stand-in')) throw new Error('Say either --stand-in or --paid-run-approved');
  const limit = BigInt(Math.round(Number(flags[flags.indexOf('--limit-usd') + 1] ?? 3) * 100)) * 10_000_000n;
  // Set before the settings are read, and never written anywhere.
  process.env.ANTHROPIC_API_KEY = paid ? (await Bun.stdin.text()).trim() : 'stand-in';
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('No key was given');

  const { claudeReader } = await import('../../src/providers/claude.provider.js');
  const { billPages, billRequest, checkBillAnswer, sideBySide, textOf } = await import('../../src/second-reader/bill-fields.js');
  const { checkFirAnswer, firRequest } = await import('../../src/second-reader/fir-fields.js');
  const { hide } = await import('../../src/second-reader/hide-names.js');
  const { parseField, readDocument } = await import('../../src/finance/document-reader.js');
  const { linesOf } = await import('../../src/finance/page-layout.js');
  const { markBill, markField, tally } = await import('./score.js');
  const { playedAnswer, standInAnswer } = await import('./stand-in.js');
  type Known = Parameters<typeof playedAnswer>[2];

  let known: Known = { text: null };
  let number = 0;
  if (!paid) globalThis.fetch = (async (_: unknown, init: RequestInit) => standInAnswer(playedAnswer(JSON.parse(String(init.body)), number++, known))) as unknown as typeof fetch;

  const reader = claudeReader();
  const asked: Asked[] = [];
  let spent = 0n;
  let most = 0n;
  let stopped = false;
  async function read<T>(paper: string, page: number, what: string, request: Omit<Parameters<typeof reader.read>[0], 'region'>, check: (value: unknown) => { result: T; dropped: number }): Promise<T | null> {
    const whole = { ...request, region: 'us' as const };
    const dearest = reader.mostItCanCost(whole);
    if (stopped || spent + dearest > limit) {
      stopped = true;
      return null;
    }
    most += dearest;
    const from = performance.now();
    const answer = await reader.read(whole);
    // What a call can cost at most is counted when the provider did not say.
    const cost = answer.usage ? reader.costOf(answer.usage, answer.model ?? reader.model, 'us') : dearest;
    spent += cost;
    let result: { result: T; dropped: number } | null = null;
    let error: string | null = answer.ok ? null : answer.error;
    try {
      if (answer.ok) result = check(answer.value);
    } catch {
      error = 'WRONG_FORM';
    }
    asked.push({ paper, page, what, ms: Math.round(performance.now() - from), usd: usd(cost), error, dropped: result?.dropped ?? 0 });
    return result?.result ?? null;
  }

  const { papers } = load<DrawnTruth>('truth.json');
  const bills: Array<{ paper: string; family: string; field: string; today: Mark; withReader: Mark; differ: boolean }> = [];
  const fields: Array<{ paper: string; field: string; today: Mark; reader: Mark | 'no answer' }> = [];
  const cuts = existsSync(join(folder, 'places.json')) ? load<FirPlace[]>('places.json') : [];
  let refused = 0;
  for (const paper of await readings()) {
    if (stopped) break;
    if (paper.refused) {
      refused++;
      continue;
    }
    const drawn = papers[paper.id];
    if (!drawn) {
      for (const place of cuts.filter((one) => one.paper === paper.id)) {
        const cut = join(folder, 'cuts', `${place.cut}.png`);
        if (!existsSync(cut)) continue; // too large a part of the page: nothing is sent in the product either
        const wanted = printedOn(place.report)[place.field]!;
        known = { text: typeof wanted === 'object' && 'has' in wanted ? [wanted.has].flat().join(' ') : String(wanted) };
        const result = await read(paper.id, place.page, place.field, firRequest(place.field, readFileSync(cut)), checkFirAnswer);
        if (stopped) break;
        fields.push({ paper: paper.id, field: place.field, today: markField(place.field, wanted, place.today), reader: result ? markField(place.field, wanted, result.text) : 'no answer' });
      }
      continue;
    }
    const stored = { pageCount: paper.total, pages: paper.pages.filter((page) => page.width > 0 && page.height > 0).map((page) => ({ page: page.pageNumber, width: page.width, height: page.height, rotation: page.rotation ?? 0, words: page.words ?? [] })) };
    const reading = readDocument(stored);
    const { total, ...rest } = drawn.truth;
    const printed: Record<string, string | undefined> = { ...rest, total: total === undefined ? undefined : `${total.slice(0, -2)}.${total.slice(-2)}` };
    known = { printed, read: (field, text) => parseField(field as 'total', text)[0]?.value ?? null };
    const answers = [];
    for (const page of billPages(stored, reading)) {
      const lines = linesOf(page);
      // The names service is not started here: only what has a fixed form is hidden. The papers are invented.
      const { text, restore } = hide(lines.map(textOf), [], []);
      const result = await read(paper.id, page.page, 'page', billRequest(text), (value) => checkBillAnswer(value, lines, restore));
      if (result) answers.push({ page: page.page, result });
    }
    if (stopped) break;
    for (const view of sideBySide(reading, answers)) {
      // The generator of the demo writes down its total only. Its other fields are printed, but not known here.
      if (drawn.family === 'demo-generator' && printed[view.field] === undefined) continue;
      bills.push({ paper: paper.id, family: drawn.family, field: view.field, ...markBill(view, printed[view.field]) });
    }
  }

  const label = paid ? `Model: ${reader.model}. All papers are invented.` : 'STAND-IN, NOT THE REAL MODEL: these numbers show that the script counts, and nothing about how well anything reads.';
  const table = (title: string, rows: Array<[string, Mark[]]>) => {
    console.log(`\n${title}\n  ${''.padEnd(34)}${['right', 'wrong', 'open', 'not printed, given', 'not printed, open'].map((name) => name.padStart(20)).join('')}`);
    for (const [name, marks] of rows) {
      const { right, wrong, open, extra, 'rightly open': empty } = tally(marks);
      console.log(`  ${name.padEnd(34)}${[right, wrong, open, extra, empty].map((count) => String(count).padStart(20)).join('')}`);
    }
  };
  console.log(`\n${label}`);
  table(`Bills and letters: ${new Set(bills.map(({ paper }) => paper)).size} papers, ${bills.length} fields`, [['today alone', bills.map(({ today }) => today)], ['today, else the second reader', bills.map(({ withReader }) => withReader)]]);
  console.log(`  both gave a value and they differ: ${bills.filter(({ differ }) => differ).length}, of these today's value is wrong: ${bills.filter(({ differ, today }) => differ && today !== 'right').length}`);
  const answered = fields.flatMap(({ reader: mark }) => (mark === 'no answer' ? [] : [mark]));
  table(`Unclear fields of police reports: ${new Set(fields.map(({ paper }) => paper)).size} papers, ${fields.length} fields`, [['today alone', fields.map(({ today }) => today)], ['the second reader', answered]]);
  const errors = asked.filter(({ error }) => error);
  console.log(`\nAsked ${asked.length} times. No answer: ${errors.length}${errors.length ? ` (${Object.entries(Object.groupBy(errors, ({ error }) => error!)).map(([error, list]) => `${error} ${list!.length}`).join(', ')})` : ''}. Quotes that are not in the file: ${asked.reduce((sum, { dropped }) => sum + dropped, 0)}. Papers our own reader refused: ${refused}.`);
  console.log(`Cost: ${usd(spent).toFixed(4)} US dollars${paid ? '' : ' if it had been real and its answers as long'}. The most these questions could cost: ${usd(most).toFixed(2)}${stopped ? `. STOPPED: the next question could have passed the limit of ${usd(limit).toFixed(2)}, so not every paper was read` : ''}.`);
  console.log('\nFor each paper: questions, seconds, US dollars');
  for (const [paper, list] of Object.entries(Object.groupBy(asked, ({ paper: name }) => name))) {
    console.log(`  ${paper.padEnd(36)}${String(list!.length).padStart(4)}${(list!.reduce((sum, { ms }) => sum + ms, 0) / 1000).toFixed(1).padStart(8)}${list!.reduce((sum, one) => sum + one.usd, 0).toFixed(4).padStart(10)}`);
  }
  save('result.json', { standIn: !paid, model: reader.model, limitUsd: usd(limit), stopped, spentUsd: usd(spent), mostUsd: usd(most), refused, bills, fields, asked });
}

if (step === 'choose') choose(Number(flags[0] ?? Infinity));
else if (step === 'places') await places();
else if (step === 'ask') await ask();
else throw new Error('Steps: choose, places, ask');
