/**
 * What a person needs beside a result: which values do not agree, and what to do next. Both follow from
 * the finding as it is stored, so older findings get them too, and neither changes the outcome.
 */
import type { FindingView, ObservationView } from '../provenance/provenance.schemas.js';
import { REFERENCE_RULE, referenceStep } from '../references/reference.rule.js';
import { OBSERVED, sameName, type Field } from './document-reader.js';

type Stored = Omit<FindingView, 'conflicts' | 'nextStep'>;
type Conflict = FindingView['conflicts'][number];
type ClaimOf = NonNullable<Stored['sources'][number]['claim']>;
type Shown = Conflict['values'][number];

export const NAMES: Record<Field, string> = {
  kind: 'Kind of paper', issuer: 'Issuer', issuerTaxId: 'Tax number of the issuer', invoiceId: 'Invoice number', revision: 'Revision', invoiceDate: 'Invoice date',
  currency: 'Currency', taxScope: 'Whether tax is included', rounding: 'Rounding rule', total: 'Sum',
};

const seen = ({ evidenceFileId, rawValue, normalizedValue, locator }: ObservationView) => ({ evidenceFileId, text: rawValue ?? normalizedValue ?? 'not known', locator });

/** What an officer put in the place of a read value, where this result rests on that. */
function correctedIn({ corrections = [] }: Partial<Stored>, claim: ClaimOf | undefined, field: Field): Shown | null {
  const found = corrections.find((one) => one.field === field && claim?.observations.some(({ evidenceFileId }) => evidenceFileId === one.evidenceFileId));
  return found ? { evidenceFileId: found.evidenceFileId, text: `${found.typed}, as an officer corrected it`, locator: found.locator } : null;
}

/** The sum a claim states, as written, or as it was added up. */
function sumOf(claim: ClaimOf): Shown | null {
  const read = claim.observations.find(({ kind }) => kind === claim.kind);
  if (read) return seen(read);
  const from = claim.observations.find(({ kind }) => kind === 'statement_entries') ?? claim.observations[0];
  return from ? { ...seen(from), text: `${claim.unit ?? ''} ${claim.normalizedValue ?? 'not known'}, added up`.trim() } : null;
}

/** Values that should be the same and are not: inside one paper, and between the two. */
export function conflictsOf(finding: Stored): Conflict[] {
  const claims = finding.sources.flatMap(({ role, claim }) => (claim && claim.kind !== 'source_authority' ? [{ role, claim }] : []));
  const [subject] = claims.filter(({ role }) => role === 'SUBJECT').map(({ claim }) => claim);
  const [other] = claims.filter(({ role }) => role !== 'SUBJECT').map(({ claim }) => claim);
  const conflicts: Conflict[] = [];

  if (finding.outcome === 'CONTRADICTED' && subject && other) {
    conflicts.push({ what: NAMES.total, values: [subject, other].map((claim) => correctedIn(finding, claim, 'total') ?? sumOf(claim)).filter((value) => value !== null) });
  }
  for (const { claim } of claims) {
    const unknown = (claim.scope.unknown ?? {}) as Partial<Record<Field, string>>;
    for (const [field, why] of Object.entries(unknown) as Array<[Field, string]>) {
      if (why !== 'CONFLICTING' || !NAMES[field] || correctedIn(finding, claim, field)) continue;
      const kind = field === 'total' ? claim.kind : OBSERVED[field];
      const different = new Map(claim.observations.filter((value) => value.kind === kind).map((value) => [value.normalizedValue, seen(value)]));
      conflicts.push({ what: `${NAMES[field]}, given in more than one way in the same file`, values: [...different.values()] });
    }
  }
  const compared = (finding.detail.compared ?? []) as Array<{ field: Exclude<Field, 'total'>; invoice: string | null; source: string | null; same: boolean | null }>;
  for (const { field, invoice, source, same } of compared) {
    // Two kinds of paper are meant to differ.
    if (same !== false || field === 'kind') continue;
    const at = (claim: ClaimOf | undefined, value: string | null): Shown[] => {
      const read = claim?.observations.find((found) => found.kind === OBSERVED[field] && sameName(found.normalizedValue ?? '') === sameName(value ?? ''));
      const corrected = correctedIn(finding, claim, field);
      return corrected ? [corrected] : read ? [seen(read)] : [];
    };
    const values = [...at(subject, invoice), ...at(other, source)];
    if (values.length === 2) conflicts.push({ what: NAMES[field], values });
  }
  return conflicts;
}

const LOOK = 'Open each place and check the value on the page yourself.';
const DECIDE = 'Then accept or dismiss this result, with your reason.';
/** The first line whose code is among the reasons is the step to take first. */
const STEPS: Array<[RegExp, string]> = [
  [/^AUTHORITY_NOT_RECORDED$/, 'Find out who sent the reply, in a way that does not rely on the reply itself. Record what you found and compare again.'],
  [/^AUTHORITY_NOT_CONFIRMED$/, 'Do not rely on this reply. Ask the supplier again through an address or number you know from elsewhere.'],
  [/^AUTHORITY_UNAVAILABLE$/, 'Try again to find out who sent the reply. Record what you found and compare again.'],
];
const OPEN_STEPS: Array<[RegExp, string]> = [
  [/^OTHER_MEANING$/, 'Ask the supplier to confirm the total of this invoice in writing, add the reply to the case and compare it.'],
  [/^PAGES_MISSING$/, 'Get a complete copy of the file, add it to the case and compare again.'],
  [/^PAGE_COUNT_UNKNOWN$/, 'Have the file read again, then compare again.'],
  [/^PAGES_(WITHOUT_TEXT|NOT_CERTAIN)$/, 'Look at the named pages yourself. If they cannot be read for certain, get a better copy and compare again.'],
  [/^ROUNDING_COARSE$/, 'Ask for a paper that gives the sum in full, add it to the case and compare again.'],
  [/^ROUNDING_/, 'Find out how both sums were rounded, choose that rule and compare again.'],
  [/_DIFFERENT$/, 'Check whether both files are about the same thing. If not, find the file that belongs here and compare again.'],
  [/_UNKNOWN$/, 'Look for the missing details on the pages. If they are not there, ask for a paper that names them and compare again.'],
  [/./, 'Get a complete statement for the whole period, add it to the case and compare again.'],
];

const firstOf = (steps: typeof STEPS, codes: string[]) => steps.find(([code]) => codes.some((own) => code.test(own)))?.[1];
/** What to do about a result that decides nothing. */
export const stepFor = (outcome: FindingView['outcome'], codes: string[]): string =>
  (outcome === 'UNVERIFIED' ? firstOf(STEPS, codes) : firstOf(OPEN_STEPS, codes)) ?? 'Look for what is missing, add it to the case and check again.';

export function nextStepOf(finding: Stored): string {
  if (finding.run.replaced) return 'A newer comparison has taken the place of this one. Work with that one.';
  if (finding.sourcesReplaced) return 'Compare again: something this result rests on has changed since.';
  if (finding.correctionState === 'NO_LONGER') return 'The correction this result rests on was taken back or replaced. Work with the result that counts now.';
  if (finding.correctionState === 'REFUSED') return 'A second officer refused the correction this result rests on. Work with the result as read.';
  if (finding.correctionState === 'WAITING') return 'A second officer has to look at the correction first. Until then this result does not count.';
  if (finding.reviews.at(-1)?.secondOfficer === 'WAITING') return 'A second officer has to look at the last decision. Until then it does not count.';
  if (finding.contests?.some(({ secondOfficer }) => secondOfficer === 'WAITING')) return 'An officer and the check do not agree. A second officer has to look at both views.';
  const decision = finding.reviews.findLast(({ secondOfficer }) => secondOfficer !== 'REFUSED' && secondOfficer !== 'NOT_ANSWERED')?.decision;
  if (decision === 'ACCEPTED' || decision === 'DISMISSED') return 'An officer has decided. Come back to it only if something new is found.';

  const ofReference = finding.ruleId === REFERENCE_RULE.id ? referenceStep(finding.detail) : null;
  if (ofReference) return ofReference;

  const codes = ((finding.detail.reasons ?? []) as Array<{ code: string }>).map(({ code }) => code);
  switch (finding.outcome) {
    case 'SUPPORTED': return `${LOOK} ${DECIDE}`;
    case 'CONTRADICTED': return `${LOOK} Ask those concerned why the values differ; there can be an ordinary reason. ${DECIDE}`;
    case 'UNVERIFIED': return firstOf(STEPS, codes) ?? 'Find out where the source comes from, record it and compare again.';
    case 'NOT_APPLICABLE': return 'This rule does not fit the file. Choose the right file and compare again.';
    case 'INCONCLUSIVE': return stepFor(finding.outcome, codes);
  }
}
