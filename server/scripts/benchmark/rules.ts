/**
 * Puts what was read from the invented files through the rules of one version of the server, and writes down plain
 * facts for every case. It takes the version's source folder as an argument and does not look at expected results.
 *
 *   bun scripts/benchmark/rules.ts <folder> <label> <server source folder> [answers label]
 *
 * A capability that the version does not have gives no facts, which is reported as such.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readManifest, type Input } from './cases.js';
import type { DrawnTruth } from './draw.js';
import type { Place } from './papers/kit.js';

export type Facts = Record<string, unknown>;
export interface Looked { facts: Facts | null; /** What went wrong inside the rule itself. */ error?: string; ms: number }
export interface Gathered { versions: Record<string, string>; cases: Record<string, Looked>; papers: Record<string, Looked>; pairs: Record<string, Looked> }

const [folder, label, source, answersLabel = label] = process.argv.slice(2) as [string, string, string, string?];
type Any = any; // Answers of several versions of a service: their form is what is being looked at.

const answersFile = join(folder, `answers-${answersLabel}.json`);
const answers: Record<string, Any> = existsSync(answersFile) ? JSON.parse(readFileSync(answersFile, 'utf8')).answers : {};
const module = async (path: string): Promise<Any | null> => {
  const file = join(source, `${path}.ts`);
  return existsSync(file) ? import(pathToFileURL(file).href) : null;
};
const [reader, rule, money, statementReader, statementRule, copies, comparing, firForm, names, frames] = await Promise.all([
  'finance/document-reader', 'finance/invoice-total.rule', 'finance/money', 'finance/statement-reader', 'finance/statement-balance.rule',
  'evidence/near-copies', 'parsers/pdf/compare-readings', 'parsers/pdf/fir-form', 'entity-resolution/name-key', 'evidence/media/frame-match',
].map(module));

const oneSpace = (text: string) => text.replace(/\s+/g, ' ').trim();
const refused = (answer: Any): Facts => ({ status: answer.status, detail: answer.body?.detail ?? '' });
const readings = (pages: Any[]) => pages.filter((page) => page.fileReading).map((page) => ({
  page: page.pageNumber, file: page.fileReading, picture: page.pictureReading, notCompared: page.notCompared, ...(page.pageClass !== 'text' && { fromPicture: true }),
}));
const checksOf = (pages: Any[]): Any[] => (comparing ? comparing.compareReadings(readings(pages)) : []);

function read(answer: Any): Facts {
  if (answer.status !== 200) return refused(answer);
  const { pages, totalPages } = answer.body;
  const checks = checksOf(pages);
  const values = checks.flatMap((check) => check.values);
  return {
    status: 200, pages: totalPages, text: oneSpace(pages.map((page: Any) => page.text).join('\n')), classes: pages.map((page: Any) => page.pageClass).join(' '),
    // Not there before the text and the picture of a page were compared.
    ...(comparing && {
      disputes: values.filter(({ status }) => status === 'different').length,
      disputed: values.filter(({ status }) => status === 'different').map(({ file, picture }) => `${file} | ${picture}`),
      onlyInText: values.filter(({ status }) => status === 'file_only').map(({ file }) => file),
      onlyInPicture: values.filter(({ status }) => status === 'picture_only').map(({ picture }) => picture),
      disagreements: values.filter(({ status }) => status !== 'same' && status !== 'not_compared').length,
      notCompared: checks.map(({ notCompared }) => notCompared ?? 'compared').join(' '),
    }),
  };
}

/** The values offered for a new case. One in dispute is offered as neither. */
function fir(answer: Any): Facts {
  if (answer.status !== 200) return refused(answer);
  const pages = answer.body.pages.filter((page: Any) => page.text?.trim()).map((page: Any) => ({ ...page, totalPages: answer.body.totalPages }));
  if (!comparing) {
    const fields = firForm.readFirForm(pages);
    return { isFir: fields !== null, ...Object.fromEntries(Object.entries(fields ?? {}).filter(([name]) => name !== 'parties' && name !== 'contents').map(([name, field]: Any) => [name, field.value])) };
  }
  const checks = checksOf(answer.body.pages);
  const fields = checks.flatMap((check) => check.values).filter(({ field }) => field);
  return {
    isFir: checks.some((check) => check.isFir),
    ...Object.fromEntries(fields.map(({ field, status, unclear, file, picture }) => [field, status === 'different' || unclear ? null : file ?? picture])),
    disputed: fields.filter(({ status }) => status === 'different').map(({ field, file, picture }) => `${field}: ${file} | ${picture}`),
    uncertain: fields.filter(({ uncertain }) => uncertain).map(({ field }) => field),
  };
}

function readingOf(id: string): Any | null {
  const answer = answers[id];
  if (!answer || answer.status !== 200 || !reader) return null;
  const checks = checksOf(answer.body.pages);
  const at = new Map(readings(answer.body.pages).map(({ page }, i) => [page, checks[i]]));
  return reader.readDocument({
    pageCount: answer.body.totalPages,
    pages: answer.body.pages.filter((page: Any) => page.width > 0 && page.height > 0).map((page: Any) => {
      const check = at.get(page.pageNumber);
      // As paper.service.ts decides it.
      const uncertain = check && (check.fromPicture || check.notCompared || check.values.some(({ status }: Any) => status !== 'same'));
      return { page: page.pageNumber, width: page.width, height: page.height, rotation: page.rotation ?? 0, words: page.words ?? [], ...(uncertain && { uncertain: true }) };
    }),
  });
}

/** Whether the place that is given for the total lies on the line where it was drawn. */
function pointsAt(drawn: Place, place: Any): boolean {
  const [left, top, right, bottom] = place.rect;
  const middle = (top + bottom) / 2;
  return place.page === drawn.page && middle > drawn.top - 3 && middle < drawn.bottom + 3 && left < drawn.right && right > drawn.left && right - left < 2 * (drawn.right - drawn.left);
}

function paper(id: string, totalAt: Place | null): Facts | null {
  const reading = readingOf(id);
  if (!reading) return answers[id] && answers[id].status !== 200 ? refused(answers[id]) : null;
  const { kind, issuer, issuerTaxId, invoiceId, revision, invoiceDate, currency, taxScope, total } = reading;
  const place = reading.seen.filter((value: Any) => value.field === 'total' && value.value !== null).at(-1)?.place;
  return {
    kind, issuer, issuerTaxId, invoiceId, revision, invoiceDate, currency, taxScope, total: total === null ? null : String(total),
    unknown: Object.entries(reading.unknown).map(([field, why]) => `${field} ${why}`), missingPages: reading.pages.missing.join(' '),
    uncertainPages: reading.pages.uncertain.join(' '),
    // A place is only given for a total that was read.
    ...(totalAt && total !== null && place && { placeOfTotal: pointsAt(totalAt, place) }),
  };
}

function compare({ invoice, source: other, authority, rounding }: Extract<Input, { compare: unknown }>['compare']): Facts | null {
  const [first, second] = [readingOf(invoice), readingOf(other)];
  if (!rule || !first || !second) return null;
  const result = rule.compareInvoiceTotal({ invoice: first, source: second, authority, rounding });
  return { outcome: result.outcome, reasons: result.reasons.map(({ code }: Any) => code), difference: result.arithmetic?.difference.minor ?? null };
}

function signatures(answer: Any): Facts {
  if (answer.status !== 200) return refused(answer);
  const { signatures: found, looseSignatureData } = answer.body;
  const [one] = found;
  return {
    status: 200, count: found.length, loose: looseSignatureData,
    ...(one && {
      problem: one.problem, bytes: one.bytes, trust: one.trust.state, coverage: one.coverage?.state ?? null, changes: one.changes.state,
      revocation: one.revocation.state, timestamp: one.time?.timestamp ?? null, authority: one.signer?.authority ?? null,
    }),
    // Any field that would sum the answers up into one verdict.
    verdictFields: Object.keys({ ...answer.body, ...one }).filter((name) => /valid|genuine|authentic|verdict|score/i.test(name)).length,
  };
}

function recording(answer: Any): Facts {
  if (answer.status !== 200) return refused(answer);
  const { tracks, audio, clocks, problems, frameTimes, duration } = answer.body;
  const video = tracks.find((track: Any) => track.kind === 'video');
  const views = (answer.views ?? []).map((view: Any) => (view.status === 200 ? view.headers['x-media-seconds'] : `refused ${view.status}`));
  return {
    status: 200, audio, seconds: duration === null ? null : Number(duration), problems: problems.join(' '), frames: video?.frames ?? null, variableRate: video?.variableRate ?? null,
    frameTimes: frameTimes?.slice(0, 12).join(' ') ?? null, clocks: clocks.map((clock: Any) => `${clock.field} ${clock.value} ${clock.zone ?? 'no zone'}`), views: views.join(' '),
    method: answer.pictures?.body?.method ?? null, compared: answer.pictures?.body?.frames?.length ?? null,
  };
}

function frame({ picture, video }: { picture: string; video: string }): Facts | null {
  const [seen, made] = [answers[picture], answers[video]?.pictures];
  if (!frames || !seen || !made) return null;
  if (seen.status !== 200 || made.status !== 200) return refused(seen.status === 200 ? made : seen);
  const compared = made.body.frames.map((one: Any) => ({ ...one, pts: BigInt(one.pts) }));
  const found = frames.closestFrame(seen.body, compared);
  const base = answers[video].body.tracks.find((track: Any) => track.kind === 'video').timeBase.split('/').map(Number);
  return { proposed: found !== null, comparable: frames.comparable(seen.body), second: found ? (Number(found.pts) * base[0]) / base[1] : null };
}

const nothing = () => copies.textPrint('');
function pictures([a, b]: [string, string]): Facts | null {
  if (!copies || !answers[a] || !answers[b]) return null;
  const [first, second] = [answers[a].body.fingerprint, answers[b].body.fingerprint];
  return { fingerprint: first !== null && second !== null, proposed: copies.likeness({ text: nothing(), picture: first }, { text: nothing(), picture: second }) !== null };
}
function texts([a, b]: [string, string]): Facts | null {
  if (!copies) return null;
  const found = copies.likeness({ text: copies.textPrint(a), picture: null }, { text: copies.textPrint(b), picture: null });
  return { proposed: found !== null, same: found?.same ?? null, onlyInFirst: found?.onlyInFirst ?? null, onlyInSecond: found?.onlyInSecond ?? null };
}

function amount(text: string): Facts | null {
  if (!money) return null;
  const read = money.parseMoney(text);
  return read.ok ? { minor: String(read.minor), currency: read.currency, entry: read.entry } : { minor: null, currency: null, entry: null, problem: read.problem };
}
function statements(files: string[]): Facts | null {
  if (!statementReader || !statementRule) return null;
  const papers = files.map((text) => statementReader.readStatement(Buffer.from(text)));
  const { outcome, reasons, counted, repeated, balanceJumps, arithmetic } = statementRule.reconcile(papers);
  return {
    outcome, reasons: reasons.map(({ code }: Any) => code), entries: papers.reduce((sum, paper) => sum + paper.entries.length, 0), counted, repeated: repeated.length,
    jumps: balanceJumps.map(({ row }: Any) => row).join(' '), difference: arithmetic?.difference.minor ?? null,
  };
}

const { papers: drawn, pairs }: DrawnTruth = existsSync(join(folder, 'truth.json')) ? JSON.parse(readFileSync(join(folder, 'truth.json'), 'utf8')) : { papers: {}, pairs: [] };
const answered = (id: string, use: (answer: Any) => Facts) => (answers[id] ? use(answers[id]) : null);

function look(input: Input): Facts | null {
  if ('read' in input) return answered(input.read, read);
  if ('fir' in input) return answered(input.fir, fir);
  if ('paper' in input) return paper(input.paper, drawn[input.paper]?.totalAt ?? null);
  if ('compare' in input) return compare(input.compare);
  if ('signatures' in input) return answered(input.signatures, signatures);
  if ('recording' in input) return answered(input.recording, recording);
  if ('frame' in input) return frame(input.frame);
  if ('pictures' in input) return pictures(input.pictures);
  if ('texts' in input) return texts(input.texts);
  if ('money' in input) return amount(input.money);
  if ('statements' in input) return statements(input.statements);
  if ('names' in input) return names?.namesListed ? { names: names.namesListed(input.names).join(' | ') } : null;
  return null;
}
function timed(work: () => Facts | null): Looked {
  const start = performance.now();
  try {
    return { facts: work(), ms: performance.now() - start };
  } catch (error) {
    return { facts: null, error: error instanceof Error ? error.message : String(error), ms: performance.now() - start };
  }
}

const versions = Object.fromEntries([rule?.INVOICE_TOTAL_RULE, statementRule?.STATEMENT_BALANCE_RULE].flatMap((one) => (one ? [[one.id, one.version]] : [])));
for (const answer of Object.values(answers)) if (answer.body?.tool) versions[answer.body.tool] = answer.body.toolVersion;

const gathered: Gathered = {
  versions,
  cases: Object.fromEntries(readManifest().cases.filter(({ input }) => !('server' in input)).map((one) => [one.id, timed(() => look(one.input))])),
  papers: Object.fromEntries(Object.entries(drawn).filter(([id, { series }]) => series && answers[id]).map(([id, { totalAt }]) => [id, timed(() => paper(id, totalAt))])),
  pairs: Object.fromEntries(pairs.filter(({ invoice }) => answers[invoice]).map(({ id, invoice, source: other }) => [id, timed(() => compare({ invoice, source: other, authority: 'AUTHENTICATED', rounding: 'EXACT' }))])),
};
writeFileSync(join(folder, `facts-${label}.json`), JSON.stringify(gathered));
console.log(`${label}: rules asked for ${Object.keys(gathered.cases).length} cases, ${Object.keys(gathered.papers).length} papers and ${Object.keys(gathered.pairs).length} pairs of the series`);
process.exit(0); // a database pool that was never used would keep the process alive
