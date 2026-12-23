/** Results of rules that compared values of this file: which still count, where each of them stands, and what they answer. */
import { COMPARISON_METHOD } from '../../finance/finance-run.js';
import { CORRECTION } from '../../provenance/corrections.js';
import type { FindingView, ObservationView } from '../../provenance/provenance.schemas.js';
import { REFERENCE_CHECK_METHOD } from '../../references/reference.service.js';
import { plainField } from '../../references/reference.rule.js';
import { kindOf } from '../what-file-is.js';
import { entry, type CheckReader, type Entry } from './check-reader.js';
import type { CheckPlace, CheckState } from './checks.schemas.js';
import type { Answer, Side } from './clashes.js';

interface Method { name: string; part: CheckPlace['part']; kinds: string[] }
const METHODS: Record<string, Method> = {
  [COMPARISON_METHOD]: { name: 'Amounts compared', part: 'AMOUNTS', kinds: ['application/pdf', 'text/csv'] },
  [REFERENCE_CHECK_METHOD]: { name: 'Compared with an authorised reference', part: 'REFERENCES', kinds: ['application/pdf'] },
};
const methodOf = (method: string): Method => METHODS[method] ?? { name: `Check "${method}"`, part: 'OTHER', kinds: [] };

const inForce = ({ reviews, decisionInForce }: FindingView) => reviews.find(({ sequence }) => sequence === decisionInForce);
/** Dismissed, replaced, or resting on a correction that does not hold: it says nothing about the file any more. */
export const stands = (finding: FindingView) =>
  !finding.run.replaced && finding.correctionState !== 'NO_LONGER' && finding.correctionState !== 'REFUSED' && inForce(finding)?.decision !== 'DISMISSED';
const isClear = ({ outcome }: FindingView) => outcome === 'SUPPORTED' || outcome === 'CONTRADICTED';
/** A result that waits for a second officer does not count until then. */
const counts = (finding: FindingView) => stands(finding) && isClear(finding) && finding.correctionState !== 'WAITING';

const seenIn = (source: FindingView['sources'][number]): ObservationView[] => [...(source.claim?.observations ?? []), ...(source.observation ? [source.observation] : [])];
const isCorrection = ({ claim }: FindingView['sources'][number]) => claim?.kind === CORRECTION;
/** The word of an officer about the papers, and not something read from one. */
const isStatement = (source: FindingView['sources'][number]) => isCorrection(source) || source.claim?.kind === 'source_authority';
/** The value a source states, or whatever was read for it. */
function valueOf(source: FindingView['sources'][number] | undefined): ObservationView | undefined {
  if (!source) return undefined;
  const seen = seenIn(source);
  return seen.find(({ kind }) => kind === source.claim?.kind) ?? seen.find(({ kind }) => kind === 'statement_entries') ?? seen[0];
}
const pageOf = (seen: ObservationView | undefined) => (seen?.locator?.kind === 'page' ? seen.locator.page : null);
const ruleOf = ({ ruleId, run, detail }: FindingView) => ({ id: ruleId, version: (detail.rule as { version?: string } | undefined)?.version ?? run.methodVersion });

function subjectOf({ scope }: FindingView): string | null {
  if (typeof scope.field === 'string') return `Field "${scope.field}"`;
  if (scope.checked === 'closing_balance') return `Closing balance of account ${scope.account ?? '(number not known)'}`;
  if (scope.checked === 'invoice_total') return [`Total of invoice ${scope.invoiceId ?? '(number not known)'}`, ...(scope.revision ? [`revision ${scope.revision}`] : [])].join(', ');
  return null;
}
/** Results with the same key answer the same question about the same value. */
const valueKey = ({ scope, ruleId }: FindingView) => (typeof scope.field === 'string' ? `field:${plainField(scope.field)}` : String(scope.checked ?? ruleId));

const says = ({ outcome, basis }: FindingView) =>
  `${basis === 'WITH_CORRECTION' ? 'With the correction of an officer, the' : 'The'} values ${outcome === 'SUPPORTED' ? 'agree' : 'do not agree'}.`;
/** An officer holds something against the result, and no decision has followed. */
const isContested = (finding: FindingView) => finding.contests.some(({ standing, secondOfficer, at }) =>
  standing === 'STANDS' && secondOfficer !== 'REFUSED' && !((inForce(finding)?.createdAt ?? '') > at));

function standingOf(finding: FindingView, isCorrected: boolean): [CheckState, string] {
  const { outcome, reviews, correctionState, firPart, sourcesReplaced } = finding;
  const decision = inForce(finding)?.decision;
  if (firPart?.counts === false) return ['NEEDS_OFFICER', 'The result rests on a file that is an FIR or looks like one, so it does not count. It has to be compared with evidence.'];
  if (correctionState === 'WAITING') return ['NEEDS_OFFICER', 'The result rests on a correction that waits for a second officer. It does not count until then.'];
  if (outcome === 'CONTRADICTED') return ['PROBLEM', says(finding)];
  if (outcome === 'NOT_APPLICABLE') return ['NOT_POSSIBLE', 'The rule does not apply to these files.'];
  if (reviews.at(-1)?.secondOfficer === 'WAITING') return ['NEEDS_OFFICER', `${says(finding)} A decision against this waits for a second officer.`];
  if (isContested(finding)) return ['NEEDS_OFFICER', 'An officer does not agree with the result, and nobody has decided yet.'];
  if (decision === 'NEEDS_MORE') return ['NEEDS_OFFICER', 'An officer asked for more work on this result.'];
  if (outcome === 'SUPPORTED') return sourcesReplaced ? ['NOT_FINISHED', 'Something the result rests on has changed since. It has to be compared again.'] : ['NO_PROBLEM_FOUND', says(finding)];
  if (isCorrected) return ['NOT_POSSIBLE', 'It cannot be said from what was read. The result with the correction of an officer stands beside it.'];
  if (decision === 'ACCEPTED') return ['NOT_POSSIBLE', 'It cannot be said from these papers, and an officer has accepted that.'];
  return ['NEEDS_OFFICER', 'It cannot be said from these papers. Something is missing or not certain.'];
}

/** Null: it does not count any more. `isCorrected`: the same comparison with an officer's correction counts. */
export function resultEntry(finding: FindingView, fileId: string, isCorrected: boolean): Entry | null {
  if (!stands(finding)) return null;
  const { name, part } = methodOf(finding.run.method);
  const [state, text] = standingOf(finding, isCorrected);
  const own = finding.sources.filter((source) => !isStatement(source)).map(valueOf).find((seen) => seen?.evidenceFileId === fileId);
  return entry({ id: fileId }, `result:${finding.id}`, name, part, state, text, {
    of: subjectOf(finding), at: finding.run.finishedAt, rule: ruleOf(finding), findingId: finding.id, page: pageOf(own),
  });
}

/** What the results that count answer: about the value they compared, about the pages they used, and that they rest on these files. */
export function answersOfResults(findings: FindingView[]): Answer[] {
  return findings.filter(counts).flatMap((finding): Answer[] => {
    const { name, part } = methodOf(finding.run.method);
    const subject = finding.sources.find(({ role }) => role === 'SUBJECT');
    const subjectFile = valueOf(subject)?.evidenceFileId;
    const other = valueOf(finding.sources.find((source) => source !== subject && !isStatement(source))) ?? valueOf(subject);
    if (!subjectFile || !other) return [];
    const side: Side = {
      id: finding.id, file: subjectFile, check: name, text: says(finding), read: other.rawValue, at: finding.run.finishedAt, rule: ruleOf(finding), results: [finding.id],
      place: { part, evidenceFileId: other.evidenceFileId, page: pageOf(other) }, of: subjectOf(finding) ?? undefined,
    };
    const used = finding.sources.filter((source) => !isStatement(source)).flatMap((source) => seenIn(source).map((seen) => ({ role: source.role, seen })));
    // Where an officer corrected a value, the result uses what the officer wrote for that place.
    const onPages = [...finding.sources.filter(isCorrection).flatMap(seenIn), ...used.map(({ seen }) => seen)];
    const speaking = new Set(used.filter(({ role }) => role === 'SUPPORTS' || role === 'CONTRADICTS').map(({ seen }) => seen.evidenceFileId));
    const isProof = finding.firPart?.counts !== false;
    return [
      ...(isProof ? [{ ...side, question: 'VALUE_AGREES' as const, about: `${subjectFile}:${valueKey(finding)}`, says: finding.outcome === 'SUPPORTED' ? 'YES' as const : 'NO' as const }] : []),
      ...onPages.flatMap(({ evidenceFileId, locator, rawValue }): Answer[] => (locator?.kind === 'page' ? [{
        ...side, file: evidenceFileId, question: 'PAGE_SAYS', about: `${evidenceFileId}:${locator.page}`, says: { used: locator.rect }, text: 'A result uses this value of the page.', read: rawValue,
        place: { part, evidenceFileId, page: locator.page },
      }] : [])),
      ...[...new Set(used.map(({ seen }) => seen.evidenceFileId))].map((file): Answer => ({
        ...side, file, question: 'MAY_BE_USED', about: file, says: speaking.has(file) ? 'SPEAKS' : 'NAMED', read: null, place: { part, evidenceFileId: file, page: null },
      })),
    ];
  });
}

const TOPIC_WITH_CORRECTION = /:corrected$/;
export const comparisons: CheckReader = {
  read(file, { findings, failedChecks }) {
    const mine = findings.filter(({ sources }) => sources.flatMap(seenIn).some(({ evidenceFileId }) => evidenceFileId === file.id));
    const corrected = new Set(mine.filter((one) => one.correctionState === 'COUNTS' && stands(one)).map(({ run }) => run.topic.replace(TOPIC_WITH_CORRECTION, '')));
    const checks = mine.flatMap((one) => resultEntry(one, file.id, one.basis === 'AS_READ' && corrected.has(one.run.topic)) ?? []);

    const broken = new Map(failedChecks.filter(({ evidenceFileIds }) => evidenceFileIds.includes(file.id)).reverse().map((one) => [one.topic, one]));
    for (const { id, method, methodVersion, finishedAt } of broken.values()) {
      const { name, part } = methodOf(method);
      checks.push(entry(file, `failed:${id}`, name, part, 'FAILED', 'The check broke off and gave no result. That says nothing about the file.', { at: finishedAt, rule: { id: method, version: methodVersion } }));
    }
    for (const [method, { name, part, kinds }] of Object.entries(METHODS)) {
      if (!kinds.includes(file.detectedMimeType) || checks.some((one) => one.name === name)) continue;
      // Sums are compared between evidence only.
      if (method === COMPARISON_METHOD && kindOf(file) !== 'EVIDENCE') continue;
      const wasSetAside = mine.some(({ run }) => run.method === method);
      checks.push(entry(file, `none:${method}`, name, part, 'NOT_POSSIBLE', wasSetAside ? 'Every result was set aside by an officer.' : 'No officer has chosen papers to compare this file with yet.'));
    }
    return { checks };
  },
};
