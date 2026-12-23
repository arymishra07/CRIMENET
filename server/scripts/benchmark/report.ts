/**
 * Puts the parts of one run together: a result file, and the same in words. Every share is given as a count out of
 * a count, seen and held-out sources apart, and refused files and broken-off cases are part of the count.
 *
 *   bun scripts/benchmark/report.ts <folder>
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BASELINES, UNCHANGED_SINCE } from './baselines.js';
import { digestOf, MANIFEST, partOf, readManifest, readMatrix, type Case } from './cases.js';
import type { DrawnTruth } from './draw.js';
import type { Gathered, Looked } from './rules.js';
import { count, interval, percentile, score, scoreSeries, VERDICTS, type Counts, type Scored } from './score.js';

const folder = process.argv[2]!;
const root = resolve(import.meta.dir, '../../..');
const json = <T>(name: string): T | null => (existsSync(join(folder, name)) ? (JSON.parse(readFileSync(join(folder, name), 'utf8')) as T) : null);
const git = (...args: string[]) => Bun.spawnSync(['git', '-C', root, ...args]);
const settings = json<{ parts: string[]; baseline: boolean; image: string }>('settings.json')!;
const manifest = readManifest();
const heldOut = (family: string) => manifest.families[family]!.heldOut;
const byId = new Map(manifest.cases.map((one) => [one.id, one]));

// ---- the cases
type Label = 'current' | 'before' | 'firstAmounts';
interface Answers { answers: Record<string, unknown>; timings: Array<{ operation: string; ms: number }>; outbound: unknown[]; counterWorks: boolean }
const labels: Label[] = ['current', 'before', 'firstAmounts'];
const facts = Object.fromEntries(labels.map((label) => [label, json<Gathered>(`facts-${label}.json`)])) as Record<Label, Gathered | null>;
const steps = { current: json<Record<string, Looked>>('facts-server-current.json'), before: json<Record<string, Looked>>('facts-server-before.json') };
const answers = { current: json<Answers>('answers-current.json'), before: json<Answers>('answers-before.json') };

const wanted = manifest.cases.filter((one) => settings.parts.includes(partOf(one)));
const lookedAt = (one: Case, label: Label): Looked | undefined => ('server' in one.input ? (label === 'firstAmounts' ? undefined : steps[label]?.[one.id]) : facts[label]?.cases[one.id]);
const current: Scored[] = wanted.map((one) => {
  const looked = lookedAt(one, 'current');
  return looked ? score(one, looked) : { ...score(one, undefined), verdict: 'error', error: 'The case was not run.' };
});
const group = (scored: Scored[], key: (one: Scored) => string): Record<string, Counts> =>
  Object.fromEntries([...new Set(scored.map(key))].map((name) => [name, count(scored.filter((one) => key(one) === name))]));
const sides = { seen: current.filter((one) => !heldOut(one.family)), heldOut: current.filter((one) => heldOut(one.family)) };

// The older rules for amounts and names were given what the current document service read: they say nothing about its other work.
const RULES_OF_FIRST_AMOUNTS = /^(amounts|names)/;
/** The same case in the oldest measured version that offered the capability. */
const pairsOfVersions = wanted.flatMap((one, i) => {
  if (one.newIn) return [];
  const labels = (['before', 'firstAmounts'] as const).filter((label) => label === 'before' || RULES_OF_FIRST_AMOUNTS.test(one.area));
  const old = labels.map((label) => ({ label, scored: score(one, lookedAt(one, label)) })).find(({ scored }) => scored.verdict !== 'not-offered');
  if (!old) return [];
  const had = lookedAt(one, old.label)?.facts ?? {};
  // Not a worse answer but none: the older version did not report this at all.
  const onlyLacking = old.scored.differences.length > 0 && old.scored.differences.every(({ field }) => had[field] === undefined);
  return [{ id: one.id, area: one.area, version: old.label, old: old.scored, onlyLacking, now: current[i]! }];
});
const unchanged = UNCHANGED_SINCE.map(({ files, ...rest }) => ({ ...rest, files, changed: git('diff', '--quiet', rest.commit, '--', ...files).exitCode !== 0 }));

// ---- questions of their own
const about = (what: NonNullable<Case['about']>[number]) => current.filter((one) => byId.get(one.id)!.about?.includes(what));
const verdictOf = ({ id }: Scored) => (lookedAt(byId.get(id)!, 'current')?.facts ?? {}).outcome;
const withOutcome = current.filter((one) => typeof byId.get(one.id)!.expect.outcome === 'string');
const notConfirmed = withOutcome.filter((one) => byId.get(one.id)!.expect.outcome !== 'SUPPORTED');
const copies = about('copy').flatMap((one) => {
  const { proposed } = byId.get(one.id)!.expect;
  return typeof proposed === 'boolean' ? [{ id: one.id, isCopy: proposed, found: (lookedAt(byId.get(one.id)!, 'current')?.facts ?? {}).proposed }] : [];
});
const placed = current.flatMap((one) => {
  const seen = (lookedAt(byId.get(one.id)!, 'current')?.facts ?? {}).placeOfTotal;
  return seen === undefined ? [] : [{ heldOut: heldOut(one.family), right: seen === true }];
});
const truth = json<DrawnTruth>('truth.json');
const series = settings.parts.includes('series') && truth && facts.current ? scoreSeries(truth, facts.current, manifest.families) : null;
for (const { heldOut: out, locator } of series?.papers ?? []) placed.push(...Array.from({ length: locator.given }, (_, i) => ({ heldOut: out, right: i < locator.right })));

// ---- time and network
const latency = Object.fromEntries((['current', 'before'] as const).flatMap((label) => {
  const timings = answers[label]?.timings ?? [];
  const byOperation = [...new Set(timings.map(({ operation }) => operation))].map((operation) => {
    const values = timings.filter((one) => one.operation === operation).map(({ ms }) => ms);
    return [operation, { count: values.length, p50: percentile(values, 0.5), p95: percentile(values, 0.95) }];
  });
  return byOperation.length ? [[label, Object.fromEntries(byOperation)]] : [];
}));
const outbound: Array<{ program: string; attempts: number; hosts: string[]; counterWorks: boolean }> = [];
for (const label of ['current', 'before'] as const) if (answers[label]) outbound.push({ program: `document service, ${label}`, attempts: answers[label].outbound.length, hosts: [], counterWorks: answers[label].counterWorks });
for (const name of readdirSync(folder).filter((file) => /^outbound-.*\.log$/.test(file))) {
  const lines = readFileSync(join(folder, name), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { host: string; trial?: true });
  const real = lines.filter(({ trial }) => !trial);
  outbound.push({ program: name.slice(9, -4), attempts: real.length, hosts: [...new Set(real.map(({ host }) => host))], counterWorks: lines.filter(({ trial }) => trial).length === 2 });
}

const matrix = readMatrix();
const checksThatAre = (coverage: string) => matrix.filter((check) => check.coverage === coverage).map(({ id }) => id);

// ---- the result file
const sources = (folderOf: string, ending: RegExp): string[] => readdirSync(folderOf, { withFileTypes: true }).flatMap((entry) =>
  (entry.isDirectory() ? sources(join(folderOf, entry.name), ending) : ending.test(entry.name) ? [join(folderOf, entry.name)] : []));
const image = settings.parts.some((part) => part !== 'rules') ? Bun.spawnSync(['docker', 'image', 'inspect', '--format', '{{.Id}}', settings.image]).stdout.toString().trim() : null;
const result = {
  about: 'Invented inputs only. Nothing here says how the program does on real documents.',
  versions: {
    code: git('rev-parse', 'HEAD').stdout.toString().trim(), uncommittedChanges: git('status', '--porcelain').stdout.toString().trim() !== '',
    manifest: manifest.version, manifestSha256: digestOf(sources(MANIFEST, /\.json$/)), fixturesSha256: digestOf(sources(import.meta.dir, /\.(ts|py)$/)),
    rulesAndTools: facts.current?.versions ?? {}, bun: Bun.version, documentImage: image, baselines: settings.baseline ? BASELINES : null,
  },
  parts: settings.parts,
  cases: { seen: count(sides.seen), heldOut: count(sides.heldOut), byArea: { seen: group(sides.seen, (one) => one.area), heldOut: group(sides.heldOut, (one) => one.area) } },
  contradictions: { cases: count(about('contradiction')), notExact: about('contradiction').filter(({ verdict }) => verdict !== 'exact').map(({ id, verdict }) => ({ id, verdict })) },
  falseConfirmations: { outOf: notConfirmed.length, found: notConfirmed.filter((one) => verdictOf(one) === 'SUPPORTED').map(({ id }) => id) },
  copies: {
    areCopies: copies.filter(({ isCopy }) => isCopy).length, missed: copies.filter(({ isCopy, found }) => isCopy && !found).map(({ id }) => id),
    areNot: copies.filter(({ isCopy }) => !isCopy).length, falselyProposed: copies.filter(({ isCopy, found }) => !isCopy && found).map(({ id }) => id),
  },
  placesOfTotals: { seen: { given: placed.filter((one) => !one.heldOut).length, right: placed.filter((one) => !one.heldOut && one.right).length }, heldOut: { given: placed.filter((one) => one.heldOut).length, right: placed.filter((one) => one.heldOut && one.right).length } },
  series,
  comparedWithOlder: settings.baseline ? { cases: pairsOfVersions.map(({ id, version, old, onlyLacking, now }) => ({ id, version, old: onlyLacking ? 'did not report it' : old.verdict, now: now.verdict })), unchanged } : null,
  latencyMs: latency, outbound,
  testMatrix: { covered: checksThatAre('covered'), part: checksThatAre('part'), none: checksThatAre('none') },
  notMeasured: { reviewTime: 'needs people', whetherTheHelpIsUnderstood: 'needs people', realDocuments: 'see docs/real-fir-evaluation.md', notYetCovered: manifest.notYetCovered },
  notExact: current.filter(({ verdict }) => verdict !== 'exact').map((one) => ({ ...one, title: byId.get(one.id)!.title, adjudication: byId.get(one.id)!.adjudication })),
};
writeFileSync(join(folder, 'result.json'), JSON.stringify(result, null, 2));

// ---- the same in words
const say = (text = '') => console.log(text);
const line = (name: string, counts: Counts) => say(`   ${name.padEnd(26)} ${String(counts.exact).padStart(3)} of ${String(counts.all).padStart(3)} exact${VERDICTS.slice(1).filter((verdict) => counts[verdict]).map((verdict) => `, ${counts[verdict]} ${verdict}`).join('')}`);
const part = (hits: number, all: number) => `${hits} of ${all}`;
say(`\n== Named cases, manifest ${manifest.version}. All inputs are invented.`);
for (const [name, scored] of [['Sources that the modules were built with', sides.seen], ['Held-out sources', sides.heldOut]] as const) {
  say(` ${name}`);
  line('all', count(scored));
  for (const [area, counts] of Object.entries(group(scored, (one) => one.area))) line(area, counts);
}
say('\n== Mistakes that matter most (named cases)');
say(`   confirmed although it should not be: ${part(result.falseConfirmations.found.length, notConfirmed.length)}`);
say(`   contradictions and hidden changes:   ${part(result.contradictions.cases.exact, result.contradictions.cases.all)} found; not found: ${result.contradictions.notExact.map(({ id, verdict }) => `${id} (${verdict})`).join(', ') || 'none'}`);
say(`   copies missed:                       ${part(result.copies.missed.length, result.copies.areCopies)}  ${result.copies.missed.join(', ')}`);
say(`   proposed as a copy and is none:      ${part(result.copies.falselyProposed.length, result.copies.areNot)}  ${result.copies.falselyProposed.join(', ')}`);
say(`   place of a total on its page:        seen ${part(result.placesOfTotals.seen.right, result.placesOfTotals.seen.given)} right, held-out ${part(result.placesOfTotals.heldOut.right, result.placesOfTotals.heldOut.given)} right (only where a total was read)`);
if (series) {
  say('\n== Drawn papers: fields read exactly / printed on the papers (o = left open, w = wrong)');
  for (const row of series.papers) say(`   ${row.heldOut ? 'held-out' : 'seen    '} ${row.family.padEnd(22)} ${row.papers} papers, ${row.rejected} refused: ${Object.entries(row.fields).map(([field, cell]) => `${field} ${cell.exact}/${cell.printed}${cell.open ? ` o${cell.open}` : ''}${cell.wrong ? ` w${cell.wrong}` : ''}`).join(', ')}`);
  say('== Drawn pairs of invoice and reply');
  for (const row of series.pairs) {
    const right = row.supportedRight + row.contradictedRight;
    const range = row.heldOut ? '' : `, 95% interval ${interval(right, row.pairs)!.map((edge) => `${Math.round(edge * 100)}%`).join(' to ')}`;
    say(`   ${row.heldOut ? 'held-out' : 'seen    '} ${row.family.padEnd(22)} decided rightly ${part(right, row.pairs)}${range}; false confirmations ${part(row.falseConfirmations, row.truthDiffers)}; contradictions left open ${part(row.missedAndOpen, row.truthDiffers)}; false contradictions ${part(row.falseContradictions, row.truthAgrees)}`);
  }
}
if (settings.baseline) {
  say('\n== The same cases in an older version');
  for (const label of ['before', 'firstAmounts'] as const) {
    const asked = pairsOfVersions.filter(({ version }) => version === label);
    if (asked.length === 0) continue;
    say(` ${BASELINES[label].commit}, ${BASELINES[label].title}`);
    for (const area of new Set(asked.map((one) => one.area))) for (const out of [false, true]) {
      const here = asked.filter((one) => one.area === area && heldOut(byId.get(one.id)!.family) === out);
      if (here.length === 0) continue;
      const lacking = here.filter(({ onlyLacking }) => onlyLacking).length;
      say(`   ${out ? 'held-out' : 'seen    '} ${area.padEnd(22)} exact ${here.filter(({ old }) => old.verdict === 'exact').length} then, ${here.filter(({ now }) => now.verdict === 'exact').length} now, of ${here.length}${lacking ? `; ${lacking} not exact then only because it did not report something` : ''}`);
    }
    const worse = asked.filter(({ old, now }) => old.verdict === 'exact' && now.verdict !== 'exact').map(({ id }) => id);
    say(`   exact then and not now: ${worse.join(', ') || 'none'}`);
  }
  for (const { what, commit, changed } of unchanged) say(`   ${what}: ${changed ? 'changed since' : 'the deciding files have not changed since'} their first version ${commit}${changed ? ', and no older run was made' : ', so there is nothing to compare'}`);
  const olderServerFailed = settings.parts.includes('server') && !Object.keys(steps.before ?? {}).length;
  if (olderServerFailed) say(' The older server was NOT RUN: its cases have no comparison in this run.');
  const compared = new Set(pairsOfVersions.map(({ id }) => id));
  const alone = wanted.filter(({ id, area, input, newIn }) => !compared.has(id) && !(olderServerFailed && 'server' in input && !newIn) && !unchanged.some(({ areas }) => areas.includes(area)));
  say(`   no baseline, because neither version offered it: ${alone.length} cases${alone.length ? `, of ${[...new Set(alone.map(({ area }) => area))].join(', ')}` : ''}`);
}
say('\n== Time in the document service, one request at a time (ms)');
for (const [label, operations] of Object.entries(latency)) for (const [operation, { count: runs, p50, p95 }] of Object.entries(operations as Record<string, { count: number; p50: number; p95: number }>)) say(`   ${label.padEnd(8)} ${operation.padEnd(26)} ${String(runs).padStart(4)} times  p50 ${p50}  p95 ${p95}`);
say('\n== Attempts to reach another machine');
for (const { program, attempts, hosts, counterWorks } of outbound) say(`   ${program.padEnd(28)} ${attempts}${hosts.length ? ` (${hosts.join(', ')})` : ''}${counterWorks ? '' : '   THE COUNTER DID NOT NOTICE ITS OWN TRIAL'}`);
say('\n== Not measured: time a review takes and whether people understand the results (needs people), real documents (docs/real-fir-evaluation.md).');
say(`\n== The ${matrix.length} checks of the research test matrix: ${checksThatAre('covered').length} have an automated test or case, ${checksThatAre('part').length} in part, ${checksThatAre('none').length} none:`);
say(`   ${checksThatAre('none').join(', ')}`);
say('\n== Every case that is not exact');
for (const one of result.notExact) say(`   ${one.verdict.padEnd(11)} ${one.id}: ${one.title}. ${one.error ?? one.differences.map(({ field, wanted: want, got }) => `${field}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)?.slice(0, 120)}`).join('; ')}`);
