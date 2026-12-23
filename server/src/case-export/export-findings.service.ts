/**
 * The results of the checks as the package carries them (`comparisons.json` and the report): what was compared,
 * where each value stands, what was missing, and what officers decided. Taken from the same answers the screens
 * get, so protected people are masked in the same way. Nothing about the export itself is in here: the same case,
 * files and rules give the same bytes, whoever exports them and whenever.
 */
import { basename } from 'node:path/posix';
import { listFindings } from '../provenance/provenance-view.service.js';
import { NAMES } from '../finance/finding-help.js';
import type { ContestView } from '../provenance/contest.schemas.js';
import { CORRECTION } from '../provenance/corrections.js';
import type { CorrectionView } from '../provenance/correction.schemas.js';
import type { FindingView, ObservationView } from '../provenance/provenance.schemas.js';
import type { SourceLocator } from '../provenance/source-locator.js';
import type { Protection } from '../sensitive/protected-text.js';
import { cleaner } from './clean-text.js';
import { LEFT_OUT } from './copy-words.js';
import type { PackagedChecks } from './export-checks.service.js';
import type { PlannedFile } from './package-plan.js';

export const FINDING_LEFT_OUT = {
  FILE_NOT_LISTED: 'It rests on a file that is not in this package.',
  STILL_NAMED: 'After redaction a protected name or number can still be made out in it.',
  MAYBE_NAMED: 'It holds a word that may be another spelling of a protected name.',
  NAME_NOT_ON_RECORD: LEFT_OUT.NAME_NOT_ON_RECORD,
} as const;
/** The result itself stays; only what was read from such a page is not repeated. */
export const NOT_PACKAGED = '[A file that is not in this package]';
export const WITHHELD = '[Left out: it stands on a page or in a file whose text is not in this package]';

type Answer = { answer: string; reason: string; by: string; at: string } | null;
/** An officer's own statement about one value. What was read stays beside it. */
export interface ManifestCorrection {
  what: string;
  read: string | null;
  corrected: string;
  typed: string;
  file: string;
  place: string | null;
  why: string;
  by: string;
  at: string;
  /** Beside what was read on the page. */
  comparison: { state: string; because: string; text: string | null; picture: string | null };
  standing: string;
  withdrawn: { reason: string; at: string } | null;
  secondOfficer: string;
  answer: Answer;
  counts: boolean;
}

/** An officer does not agree with this result. Their view, its basis, and what the check answers stay beside each other. */
export interface ManifestContest {
  says: string;
  reason: string;
  basis: { kind: string; text: string; file: string | null; place: string | null };
  by: string;
  at: string;
  standing: string;
  /** Null: the check broke off, which says nothing. `error` says why. */
  recheck: {
    answer: string; outcome: string; because: string;
    steps: Array<{ what: string; found: string; holds: boolean | null; places: Array<{ file: string; place: string | null }> }>;
    missing: string[]; nextStep: string;
  } | null;
  checkedAt: string | null;
  error: string | null;
  state: string;
  secondOfficer: string;
  answer: Answer;
}

export interface ManifestFinding {
  id: string;
  title: string;
  /** WITH_CORRECTION: worked out as if the corrections of an officer held. `asRead` names the result without them. */
  basis: FindingView['basis'];
  asRead: { findingId: string; outcome: string } | null;
  corrections: ManifestCorrection[];
  /** Only COUNTS may be taken as a result of the case. Null: it rests on no correction. */
  correctionState: FindingView['correctionState'];
  /** What the rule found. No decision changes it. */
  outcome: string;
  ruleId: string;
  ruleVersion: string | null;
  comparedAt: string;
  /** A newer comparison has taken its place. */
  replaced: boolean;
  /** Something it rests on has changed since. */
  sourcesReplaced: boolean;
  calculation: string | null;
  /** What has to be said when an FIR takes part in it. Null: none does. */
  fir: string | null;
  missing: string[];
  sources: Array<{ role: string; what: string; value: string | null; file: string; sha256: string; place: string | null }>;
  conflicts: Array<{ what: string; values: Array<{ value: string; file: string; place: string | null }> }>;
  /** What an officer recorded about where the other paper comes from. */
  origin: { state: string; method: string; statement: string | null; recordedBy: string; recordedAt: string } | null;
  /** `inView`: the points on which checks did not agree and that the officer had in view when accepting. */
  decisions: Array<{ decision: string; reason: string; by: string; at: string; secondOfficer: string; answer: Answer; inView?: string[] }>;
  /** The number of the decision that counts now. Null: none does. */
  decisionInForce: number | null;
  contests: ManifestContest[];
  nextStep: string;
}
export interface ManifestFindings {
  findings: ManifestFinding[];
  /** Results that rest on a file which is not in this package. */
  findingsLeftOut: number;
  /** Checks that broke off. They say nothing about the case. */
  failedChecks: Array<{ error: string; at: string; files: string[] }>;
}

/** What the package adds for somebody who wants to repeat the check. */
export interface PackagedFinding extends ManifestFinding {
  run: { id: string; version: number | null; method: string; methodVersion: string };
  /** `sha256` and `locator` are about the original, which is not in the package. */
  sources: Array<ManifestFinding['sources'][number] & { fileId: string; documentVersion: number; locator: SourceLocator | null }>;
  sourceCount: FindingView['sourceCount'];
  /** For a field beside an authorised reference: matches, differs or not covered, in words, and what that does not show. */
  says: string | null;
  limits: string[];
  reference: Reference | null;
}
interface Reference { agency: string; authorisedBy: string; authorityReference: string; signer: { name: string | null; issuer: string | null } | null; test: boolean }
export interface PackagedFindings extends ManifestFindings {
  /** 2: with corrections of officers, results they contest, and answers of second officers. */
  version: '2';
  about: string;
  findings: PackagedFinding[];
  /** Every result that is not shown, with the reason. */
  leftOut: Array<{ id: string; ruleId: string; outcome: string; code: keyof typeof FINDING_LEFT_OUT; reason: string }>;
  /** Every check of each file beside the others. Only in a package, not in what is shown before it is made. */
  checks?: PackagedChecks;
}

const ABOUT = 'Each result says what was compared, by which rule and version, where in the original it stands, and what officers decided about it. '
  + 'A result speaks only about the values it names. It does not show that a file is genuine or that anybody did anything. '
  + 'A result with the basis WITH_CORRECTION rests on what an officer says a paper reads, and not on what was read. '
  + 'Where an officer contests a result, the result, their view and what the check answers stay beside each other. '
  + 'What waits for a second officer, or was refused by one, does not count. '
  + 'A check that broke off says nothing about the case.';

interface Detail {
  rule?: { version: string };
  reasons?: Array<{ text: string; evidenceFileId?: string }>;
  arithmetic?: { operation: string } | null;
  authority?: { state: string; method: string; recordedBy: string; recordedAt: string } | null;
  says?: string;
  limits?: string[];
  reference?: Reference;
  asRead?: { findingId: string; outcome: string };
}
/** An officer typed these; they stand on no page. */
const OFFICERS_WORDS = ['source_authority', 'authorised_reference'];

function placeOf(locator: SourceLocator | null): string | null {
  switch (locator?.kind) {
    case 'page': return `page ${locator.page}`;
    case 'row': return `${locator.sheet ? `sheet ${locator.sheet}, ` : ''}row ${locator.row}`;
    case 'time': return `${(locator.startMs / 1000).toFixed(1)} s to ${(locator.endMs / 1000).toFixed(1)} s`;
    default: return null;
  }
}

const WITH_CORRECTION = ', with the officer\'s correction';
const answerOf = (answer: CorrectionView['answer']): Answer => answer && { ...answer, by: answer.by.name };

function titleOf({ scope, ruleId, detail }: FindingView, isWhole: boolean): string {
  const { reference } = detail as Detail;
  if (reference) return `Field "${scope.field}" beside the answer of ${reference.agency}`;
  // Numbers and names in a title were read from the same pages as the values.
  if (scope.checked === 'closing_balance') return isWhole ? `Closing balance of account ${scope.account ?? '(number not known)'}` : 'Closing balance of an account';
  if (scope.checked !== 'invoice_total') return ruleId;
  if (!isWhole) return 'Total of an invoice';
  return [`Total of invoice ${scope.invoiceId ?? '(number not known)'}`, `revision ${scope.revision ?? 'not known'}`, scope.issuer].filter(Boolean).join(', ');
}

/** What each source of a finding stands for: the value a claim states, or whatever was read for it. */
function readingsOf(finding: FindingView): Array<{ role: string; what: string; seen: ObservationView }> {
  return finding.sources.flatMap(({ role, claim, observation }) => {
    const seen = observation ?? claim?.observations.find(({ kind }) => kind === claim.kind) ?? claim?.observations.find(({ kind }) => kind === 'statement_entries') ?? claim?.observations[0];
    return seen ? [{ role, what: claim?.kind ?? seen.kind, seen }] : [];
  });
}

const observationsOf = (finding: FindingView): ObservationView[] => finding.sources.flatMap(({ claim, observation }) => [...(claim?.observations ?? []), ...(observation ? [observation] : [])]);
const filesOf = (finding: FindingView) =>
  [...observationsOf(finding), ...((finding.detail as Detail).reasons ?? [])].flatMap(({ evidenceFileId }) => (evidenceFileId ? [evidenceFileId] : []));

type Place = Pick<ObservationView, 'evidenceFileId' | 'locator'>;
interface PackagedFile { name: string; sha256: string; shows: (locator: SourceLocator | null) => boolean }
/** The files of the package by their ids. A name is that of the copy, so that it can be found there. */
const packaged = (planned: PlannedFile[]) => new Map(planned.map(({ file, name, path, result }): [string, PackagedFile] => {
  const copy = 'copy' in result ? result.copy : null;
  return [file.id, {
    name: path ? basename(path) : name, sha256: file.sha256Hash,
    shows: (locator) => Boolean(copy) && (locator?.kind === 'page' && file.detectedMimeType === 'application/pdf' ? copy!.pages.includes(locator.page) : copy!.pagesLeftOut.length === 0),
  }];
}));

function describe(finding: FindingView, files: Map<string, PackagedFile>): PackagedFinding {
  const detail = finding.detail as Detail;
  const { run } = finding;
  const name = (id: string) => files.get(id)!.name;
  const shows = ({ evidenceFileId, locator }: Place) => files.get(evidenceFileId)!.shows(locator);
  const isWhole = observationsOf(finding).every((seen) => OFFICERS_WORDS.includes(seen.kind) || shows(seen));
  const correction = (one: CorrectionView): ManifestCorrection => {
    // The value of an officer stands on the page too, or says what is there.
    const shown = shows(one);
    const text = <T extends string | null>(value: T) => (value === null || shown ? value : WITHHELD);
    return {
      what: NAMES[one.field], read: text(one.read), corrected: text(one.corrected), typed: text(one.typed), file: name(one.evidenceFileId), place: placeOf(one.locator),
      why: text(one.why), by: one.by.name, at: one.at, standing: one.standing, withdrawn: one.withdrawn,
      comparison: { state: one.comparison.state, because: one.comparison.because, text: text(one.comparison.text), picture: text(one.comparison.picture) },
      secondOfficer: one.secondOfficer, answer: answerOf(one.answer), counts: one.counts,
    };
  };
  const readings = readingsOf(finding).filter(({ what }) => what !== CORRECTION);
  const statement = readings.find(({ what }) => what === 'source_authority')?.seen.rawValue ?? null;
  const valueOf = (what: string, seen: ObservationView) => {
    const value = seen.kind === what || seen.kind === 'statement_entries' ? seen.rawValue ?? seen.normalizedValue : null;
    return value === null || OFFICERS_WORDS.includes(seen.kind) || shows(seen) ? value : WITHHELD;
  };
  const contest = ({ basis, by, recheck, answer, ...one }: ContestView): ManifestContest => {
    const places = [...(basis.evidenceFileId ? [{ evidenceFileId: basis.evidenceFileId, locator: basis.locator }] : []), ...(recheck?.steps ?? []).flatMap((step) => step.places)];
    // The words of the officer and of the check repeat what was read there.
    const shown = isWhole && places.every((place) => files.has(place.evidenceFileId) && (place.locator === null || shows(place)));
    const text = (value: string) => (shown ? value : WITHHELD);
    const file = (id: string) => files.get(id)?.name ?? NOT_PACKAGED;
    return {
      says: one.says, reason: text(one.reason), by: by.name, at: one.at, standing: one.standing,
      basis: { kind: basis.kind, text: text(basis.text), file: basis.evidenceFileId && file(basis.evidenceFileId), place: placeOf(basis.locator) },
      recheck: recheck && {
        answer: recheck.answer, outcome: recheck.outcome, because: text(recheck.because), missing: recheck.missing.map(text), nextStep: recheck.nextStep,
        steps: recheck.steps.map(({ what, found, holds, places: at }) => ({
          what: text(what), found: text(found), holds, places: at.map(({ evidenceFileId, locator }) => ({ file: file(evidenceFileId), place: placeOf(locator) })),
        })),
      },
      checkedAt: one.checkedAt, error: one.error, state: one.state, secondOfficer: one.secondOfficer, answer: answerOf(answer),
    };
  };
  return {
    id: finding.id,
    title: titleOf(finding, isWhole) + (finding.basis === 'WITH_CORRECTION' ? WITH_CORRECTION : ''),
    basis: finding.basis,
    asRead: detail.asRead ?? null,
    corrections: finding.corrections.map(correction),
    correctionState: finding.correctionState,
    outcome: finding.outcome,
    ruleId: finding.ruleId,
    ruleVersion: detail.rule?.version ?? null,
    comparedAt: run.finishedAt,
    run: { id: run.id, version: run.version, method: run.method, methodVersion: run.methodVersion },
    replaced: run.replaced,
    sourcesReplaced: finding.sourcesReplaced,
    calculation: detail.arithmetic ? (isWhole ? detail.arithmetic.operation : WITHHELD) : null,
    says: detail.says ?? null,
    fir: finding.firPart?.note ?? null,
    missing: (detail.reasons ?? []).map(({ text, evidenceFileId }) => (evidenceFileId ? `${name(evidenceFileId)}: ${text}` : text)),
    sources: readings.filter(({ what }) => what !== 'source_authority').map(({ role, what, seen }) => ({
      role, what, value: valueOf(what, seen), file: name(seen.evidenceFileId), sha256: files.get(seen.evidenceFileId)!.sha256, place: placeOf(seen.locator),
      fileId: seen.evidenceFileId, documentVersion: seen.documentVersion, locator: seen.locator,
    })),
    sourceCount: finding.sourceCount,
    conflicts: finding.conflicts.map(({ what, values }) => ({
      what, values: values.map((value) => ({ value: shows(value) ? value.text : WITHHELD, file: name(value.evidenceFileId), place: placeOf(value.locator) })),
    })),
    origin: detail.authority
      ? { state: detail.authority.state, method: detail.authority.method, statement, recordedBy: detail.authority.recordedBy, recordedAt: detail.authority.recordedAt }
      : null,
    reference: detail.reference
      ? (({ agency, authorisedBy, authorityReference, signer, test }) => ({ agency, authorisedBy, authorityReference, signer, test }))(detail.reference) : null,
    decisions: finding.reviews.map(({ decision, reason, reviewer, createdAt, secondOfficer, answer, clashesSeen }) => ({
      decision, reason, by: reviewer.name, at: createdAt, secondOfficer, answer: answerOf(answer), ...(clashesSeen && { inView: [...new Set(clashesSeen.map(({ question }) => question))] }),
    })),
    decisionInForce: finding.decisionInForce,
    contests: finding.contests.map(contest),
    nextStep: finding.nextStep,
    limits: detail.limits ?? [],
  };
}

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object') return [];
  return Object.values(value).flatMap(stringsOf);
}
const order = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);

export async function findingsForExport(caseId: string, planned: PlannedFile[], protection: Protection): Promise<PackagedFindings> {
  const files = packaged(planned);
  const all = new Map<string, FindingView>();
  let failed: Awaited<ReturnType<typeof listFindings>>['failedChecks'] = [];
  for (let page = 1, total = 1; (page - 1) * 100 < total; page++) {
    const answer = await listFindings(caseId, { includeReplaced: true, page, pageSize: 100 });
    failed = answer.failedChecks;
    total = answer.total;
    // By id: one that is made meanwhile moves the pages.
    for (const finding of answer.findings) all.set(finding.id, finding);
  }
  const inPackage = (ids: string[]) => ids.every((id) => files.has(id));

  const findings: PackagedFinding[] = [];
  const leftOut: PackagedFindings['leftOut'] = [];
  for (const finding of all.values()) {
    const shown = inPackage(filesOf(finding)) ? describe(finding, files) : null;
    const code = !shown ? 'FILE_NOT_LISTED' : protection.withoutName > 0 ? 'NAME_NOT_ON_RECORD' : protection.doubt(stringsOf(shown).join('\n'));
    if (code) leftOut.push({ id: finding.id, ruleId: finding.ruleId, outcome: finding.outcome, code, reason: FINDING_LEFT_OUT[code] });
    else findings.push(shown!);
  }
  const clean = cleaner(protection);
  return {
    version: '2',
    about: ABOUT,
    // The newest first, whatever order the database gives them in.
    findings: findings.sort((a, b) => order(b.comparedAt, a.comparedAt) || Number(a.replaced) - Number(b.replaced) || order(a.id, b.id)),
    findingsLeftOut: leftOut.filter(({ code }) => code === 'FILE_NOT_LISTED').length,
    leftOut: leftOut.sort((a, b) => order(a.id, b.id)),
    failedChecks: failed.filter(({ evidenceFileIds }) => inPackage(evidenceFileIds)).map(({ error, finishedAt, evidenceFileIds }) => ({
      error: clean(error), at: finishedAt, files: evidenceFileIds.map((id) => files.get(id)!.name),
    })).sort((a, b) => order(b.at, a.at) || order(a.error, b.error)),
  };
}
