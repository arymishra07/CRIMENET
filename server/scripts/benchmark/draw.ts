/**
 * Draws the invented papers and lists them for read_inputs.py. What is written on them goes into a file of its own,
 * so that whoever reads them is not given the answer.
 *
 *   bun scripts/benchmark/draw.ts <folder>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makePapers } from '../demo-review/papers.js';
import { drawReports } from './papers/fir.js';
import { heldOutPapers, type Pair } from './papers/held-out.js';
import { heldOutPapers2 } from './papers/held-out-2.js';
import { draw, type Place, type Truth } from './papers/kit.js';
import { SEEN_PAPERS } from './papers/seen.js';

export interface PaperTruth { family: string; /** Drawn from a seed: one of a series, counted apart from the named cases. */ series: boolean; truth: Truth; totalAt: Place | null }
export interface DrawnTruth { papers: Record<string, PaperTruth>; pairs: Pair[] }

/** The demo was tried with the seeds 1 to 40. These are others. */
const SEEN_SEEDS = Array.from({ length: 20 }, (_, i) => 1001 + i);
const HELD_OUT_SEED = 17_000;
const HELD_OUT_2_SEED = 28_000;

if (import.meta.main) {
  const folder = process.argv[2]!;
  const inputs = join(folder, 'inputs');
  mkdirSync(inputs, { recursive: true });
  const jobs: Array<{ id: string; op: 'analyze'; file: string; part: 'files' | 'series' }> = [];
  const truth: DrawnTruth = { papers: {}, pairs: [] };
  const font = join(folder, 'hindi.ttf');
  const keep = (id: string, bytes: Buffer, part: 'files' | 'series', known?: PaperTruth) => {
    writeFileSync(join(inputs, `${id}.pdf`), bytes);
    jobs.push({ id, op: 'analyze', file: `${id}.pdf`, part });
    if (known) truth.papers[id] = known;
  };

  const heldOut = heldOutPapers(HELD_OUT_SEED);
  const heldOut2 = heldOutPapers2(HELD_OUT_2_SEED);
  for (const [papers, series] of [[SEEN_PAPERS, false], [heldOut.papers, true], [heldOut2.papers, true]] as const) {
    for (const paper of papers) {
      const { bytes, totalAt } = await draw(paper, font);
      keep(paper.id, bytes, series ? 'series' : 'files', { family: paper.family, series, truth: paper.truth, totalAt });
    }
  }
  truth.pairs.push(...heldOut.pairs, ...heldOut2.pairs);
  for (const seed of SEEN_SEEDS) {
    const { papers, written } = await makePapers(seed);
    const [invoice, reply] = papers.slice(-2);
    keep(`demo-${seed}`, invoice!.bytes, 'series', { family: 'demo-generator', series: true, truth: { kind: 'INVOICE', total: written.invoice, currency: 'INR' }, totalAt: null });
    keep(`demo-${seed}-reply`, reply!.bytes, 'series', { family: 'demo-generator', series: true, truth: { kind: 'SUPPLIER_CONFIRMATION', total: written.reply, currency: 'INR' }, totalAt: null });
    truth.pairs.push({ id: `demo-${seed}`, family: 'demo-generator', invoice: `demo-${seed}`, source: `demo-${seed}-reply`, expect: written.invoice === written.reply ? 'SUPPORTED' : 'CONTRADICTED' });
  }
  for (const { id, bytes } of await drawReports(font)) keep(id, bytes, 'files');

  // Whichever part is wanted is chosen when they are read.
  writeFileSync(join(folder, 'jobs-drawn.json'), JSON.stringify(jobs));
  writeFileSync(join(folder, 'truth.json'), JSON.stringify(truth));
  console.log(`${jobs.length} papers drawn`);
}
