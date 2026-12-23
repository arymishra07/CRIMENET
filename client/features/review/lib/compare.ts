/** What two records hold in common, and which files name each of them. */
import type { CaseChartData } from '@/features/link-chart/types';
import type { CandidateSide, MatchExplanation, MatchMethod } from '../api/candidate';

export const MATCH_METHODS: Record<MatchMethod, string> = {
  FUZZY: 'Similar spelling of the name',
  PHONETIC: 'Names that sound alike',
  SECONDARY_SIGNAL: 'A similar name, and something else in common',
  FACE_EMBEDDING: 'Similar face',
};

/** What moved the score, in words. */
export function reasons(why: MatchExplanation): string[] {
  const count = (n: number | undefined, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many} in common`] : []);
  return [
    ...count(why.sharedPhones, 'phone number', 'phone numbers'),
    ...count(why.sharedAccounts, 'bank account', 'bank accounts'),
    ...count(why.sharedVehicles, 'vehicle', 'vehicles'),
    ...(why.sameDateOfBirth === true ? ['The same date of birth'] : []),
    ...(why.sameDateOfBirth === false ? ['Different dates of birth, which lowered the score'] : []),
    ...(typeof why.faceSimilarity === 'number' ? [`Confirmed faces look alike (similarity ${why.faceSimilarity.toFixed(2)}, uncalibrated)`] : []),
    ...(why.caseOverlap === true ? ['The score was raised for a case in common'] : []),
    ...(why.caseOverlap === false ? ['No case in common was counted'] : []),
    ...(why.nearby && !why.caseOverlap ? ['Their cases are from one station or close together'] : []),
  ];
}

export interface Identifiers {
  phones: string[];
  accounts: string[];
  vehicles: string[];
}

export function identifiers(side: CandidateSide): Identifiers {
  const unique = (values: Array<string | null | undefined>) => [...new Set(values.filter((v): v is string => !!v))];
  return {
    phones: unique(side.ownershipClaims.map((c) => c.phone?.number)),
    accounts: unique(side.ownershipClaims.map((c) => c.bankAccount && `${c.bankAccount.accountNumber} (${c.bankAccount.ifsc})`)),
    vehicles: unique(side.ownershipClaims.map((c) => c.vehicle?.plateNumber)),
  };
}

const names = (side: CandidateSide) =>
  [side.fullName, ...side.aliases].filter((n): n is string => !!n).map((n) => n.trim().toLowerCase());

/** Only what both records state. Nothing is compared for a protected person. */
export function compare(a: CandidateSide, b: CandidateSide): { same: string[]; differs: string[] } {
  const same: string[] = [];
  const differs: string[] = [];
  if (a.isRedacted || b.isRedacted) return { same, differs };

  const left = identifiers(a);
  const right = identifiers(b);
  const shared = (label: string, x: string[], y: string[]) =>
    x.filter((value) => y.includes(value)).forEach((value) => same.push(`${label}: ${value}`));

  if (names(a).some((name) => names(b).includes(name))) same.push('A name or alias, letter for letter');
  shared('Phone', left.phones, right.phones);
  shared('Bank account', left.accounts, right.accounts);
  shared('Vehicle', left.vehicles, right.vehicles);
  if (a.caseLinks.some((x) => b.caseLinks.some((y) => y.caseId === x.caseId))) same.push('Linked to the same case');

  const field = (label: string, x: string | null, y: string | null) => {
    if (x && y) (x.toLowerCase() === y.toLowerCase() ? same : differs).push(label);
  };
  field('Date of birth', a.dateOfBirth?.slice(0, 10) ?? null, b.dateOfBirth?.slice(0, 10) ?? null);
  field('Gender', a.gender, b.gender);
  return { same, differs };
}

/** Files that name the record, carry a claim about it, or show its face. */
export function filesFor(side: CandidateSide, chart: CaseChartData) {
  const ids = new Set<string>([
    ...chart.links.filter((l) => l.kind === 'named-in' && l.source === side.id).map((l) => l.target),
    ...side.ownershipClaims.flatMap((c) => (c.sourceEvidenceId ? [c.sourceEvidenceId] : [])),
    ...side.faceEmbeddings.map((f) => f.evidenceFileId),
  ]);
  const listed = chart.evidence.filter((file) => ids.has(file.id));
  return { listed, others: ids.size - listed.length };
}
