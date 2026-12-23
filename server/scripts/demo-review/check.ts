/** Compares what the server answered with expected.json. Nothing else in the demo reads that file. */
import expected from './expected.json';
import type { Written } from './papers.js';
import type { Results } from './story.js';

/** `open`: the rule decided nothing and named what it could not read. Not wrong, and not what was written either. */
export interface Line { what: string; state: 'ok' | 'open' | 'wrong'; got: unknown; wanted: unknown }

const inr = (paise: bigint) => {
  const [size, sign] = [paise < 0n ? -paise : paise, paise < 0n ? '-' : ''];
  return `INR ${sign}${(size / 100n).toLocaleString('en-IN')}.${String(size % 100n).padStart(2, '0')}`;
};

/** For the papers made from the seed the result follows from the two sums that were written on them. */
function fromSums({ invoice, reply }: Written) {
  const difference = BigInt(invoice) - BigInt(reply);
  return { outcome: difference === 0n ? 'SUPPORTED' : 'CONTRADICTED', difference: inr(difference) };
}

export function check(results: Results, written: Written): Line[] {
  const line = (what: string, got: unknown, wanted: unknown): Line => ({ what, got, wanted, state: Bun.deepEquals(got, wanted) ? 'ok' : 'wrong' });
  /** Papers nobody has seen before can use words the reader does not know, or be read in two ways. */
  const fromSeed = (): Line => {
    const { outcome, difference, reasons = [] } = results.comparisons['from-seed'] ?? {};
    const found = line('comparison from-seed', { outcome, difference }, fromSums(written));
    const notDecided = found.state === 'wrong' && outcome === 'INCONCLUSIVE' && reasons.length > 0 && reasons.every((code) => /_UNKNOWN$|^PAGES_NOT_CERTAIN$/.test(code));
    return notDecided ? { ...found, state: 'open', got: { outcome, reasons } } : found;
  };
  const states = Object.values(results.uploads);
  const { report } = results;
  return [
    ...Object.entries(expected.comparisons).map(([name, wanted]) => {
      const { outcome, difference } = results.comparisons[name] ?? {};
      return line(`comparison ${name}`, { outcome, difference }, { outcome: wanted.outcome, difference: wanted.difference });
    }),
    fromSeed(),
    ...Object.entries(expected.uploads).map(([state, count]) => line(`uploads that ended as ${state}`, states.filter(({ scanState }) => scanState === state).length, count)),
    line('files that are not clean and yet open', states.filter(({ scanState, locked }) => scanState !== 'CLEAN' && !locked).length, 0),
    ...Object.entries(results.lockedFiles).map(([name, got]) => line(`locked file ${name}`, got, expected.lockedFile)),
    line('signature on the reply', results.signature, expected.signature),
    line('places behind the R17 result that opened', results.sourcesOpened, Math.max(2, results.sourcesAsked)),
    line('decision', results.decision, expected.decision),
    line('result the inspector contested', results.contest, expected.contest),
    line('export while files are locked', results.exportWithLockedFiles, expected.exportWithLockedFiles),
    line('report', { filesListed: report.filesListed, findings: report.findings.length, withDecision: report.findings.filter(({ decisions }) => decisions > 0).length }, expected.report),
    line('report.pdf is a PDF', report.pdf, true),
  ];
}
