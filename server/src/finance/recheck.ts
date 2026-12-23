/**
 * Works a contested result out once more, from the original files and with the basis of the officer applied. Fixed
 * rules only: it names each step, what it found, where that stands and what is missing. It says nothing about the
 * officer, and it does not change the result that was there before.
 */
import { isAboutTheFile, readWorkingCopy } from '../evidence/copies/working-copy.js';
import type { FindingOutcome } from '../generated/prisma/client.js';
import { compareReadings } from '../parsers/pdf/compare-readings.js';
import { readPdf } from '../parsers/pdf/extract-pages.js';
import type { Recheck, RecheckAnswer } from '../provenance/contest.schemas.js';
import type { SourceLocator, SourcePlace } from '../provenance/source-locator.js';
import { checkCalculation } from './calculation.js';
import { compareWithPage, withCorrections, type Correction, type StoredPage } from './correct-value.js';
import { readDocument, type DocumentReading, type Rounding } from './document-reader.js';
import { NAMES, stepFor } from './finding-help.js';
import { compareInvoiceTotal, INVOICE_TOTAL_RULE, type AuthorityState, type Reason } from './invoice-total.rule.js';
import { formatMoney } from './money.js';
import { isUncertain } from './paper.service.js';
import { checkRequirements } from './requirements.js';
import { reconcile } from './statement-balance.rule.js';
import { readStatement, type StatementReading } from './statement-reader.js';

/** The check could not be made. That is an error, and never an answer. */
export class RecheckBrokeOff extends Error {}

export interface OriginalFile { id: string; name: string; sha256Hash: string; detectedMimeType: string }
export interface Original extends OriginalFile { document?: { reading: DocumentReading; pages: StoredPage[] }; statement?: StatementReading }

export type FileCorrection = Correction & { evidenceFileId: string };
export type AppliedBasis =
  | { kind: 'VALUE_READ_WRONG'; correction: FileCorrection; typed: string }
  | { kind: 'OTHER_FILE'; file: Original; place: { page: number } | { row: number }; authority: AuthorityState | null }
  | { kind: 'RULE_DOES_NOT_FIT'; requirement: string }
  | { kind: 'CALCULATION'; calculation: string }
  | { kind: 'OUTSIDE_KNOWLEDGE' };

/** Reads a file again from the bytes that were received, after comparing their fingerprint. Nothing stored is used. */
export async function readOriginal(file: OriginalFile): Promise<Original> {
  const bytes = await readWorkingCopy(file.id).catch((error: unknown) => {
    throw new RecheckBrokeOff(isAboutTheFile(error)
      ? 'A stored file is not the one that was received: its fingerprint has changed. Nothing was worked out from it.'
      : 'A file could not be fetched from the store.');
  });
  try {
    if (file.detectedMimeType === 'text/csv') return { ...file, statement: readStatement(bytes) };
    if (file.detectedMimeType !== 'application/pdf') return file;
    const { pagesInFile, layout, readings } = await readPdf(bytes);
    const checks = compareReadings(readings);
    const pages: StoredPage[] = layout.map((page) => ({ ...page, textCheck: checks[readings.findIndex((reading) => reading.page === page.page)] ?? null }));
    const reading = readDocument({ pageCount: pagesInFile, pages: pages.map(({ textCheck, ...page }) => ({ ...page, ...(isUncertain(textCheck) && { uncertain: true as const }) })) });
    return { ...file, document: { reading, pages } };
  } catch {
    throw new RecheckBrokeOff('A file could not be read again.');
  }
}

type Step = Recheck['steps'][number];
const at = ({ id, sha256Hash }: OriginalFile, place: SourcePlace | null): Step['places'][number] =>
  ({ evidenceFileId: id, locator: place && { evidenceFileId: id, sha256: sha256Hash, ...place } as SourceLocator });

/** The sum a file states, and where. */
export function sumOf(file: Original): { text: string; value: bigint | null; place: SourcePlace | null } {
  const { document, statement } = file;
  const value = document ? document.reading.total : statement?.closing ?? null;
  const currency = (document?.reading ?? statement)?.currency ?? null;
  const row = statement?.seen.find(({ field }) => field === 'closing')?.row;
  const place = document?.reading.seen.find(({ field }) => field === 'total')?.place ?? (row ? { kind: 'row' as const, row, sheet: null, column: null } : null);
  return { text: value === null ? 'no sum could be read for certain' : currency ? formatMoney({ minor: value, currency }) : 'a sum without a known currency', value, place };
}

interface Rule { outcome: FindingOutcome; reasons: Array<Reason & { from?: Original }>; operation: string | null }

const applied = (file: Original, corrections: FileCorrection[]): DocumentReading => {
  const { reading, pages } = file.document!;
  const own = corrections.filter(({ evidenceFileId }) => evidenceFileId === file.id);
  return own.length ? withCorrections(reading, own, pages) : reading;
};

function runRule(ruleId: string, files: Original[], corrections: FileCorrection[], authority: AuthorityState | null, rounding?: Rounding): Rule {
  if (ruleId !== INVOICE_TOTAL_RULE.id) {
    const { outcome, reasons, arithmetic } = reconcile(files.map(({ statement }) => statement!));
    return { outcome, reasons: reasons.map((reason) => ({ ...reason, from: files[reason.file ?? -1] })), operation: arithmetic && `${arithmetic.operation}, and the statement says ${arithmetic.stated!.text}` };
  }
  const [invoice, source] = files as [Original, Original];
  const { outcome, reasons, arithmetic } = compareInvoiceTotal({ invoice: applied(invoice, corrections), source: applied(source, corrections), authority, rounding });
  // These texts name their paper themselves.
  return { outcome, reasons, operation: arithmetic?.operation ?? null };
}

const isDecided = (outcome: FindingOutcome) => outcome === 'SUPPORTED' || outcome === 'CONTRADICTED';
const GIVES: Record<string, string> = { SUPPORTED: 'that the values agree', CONTRADICTED: 'that the values do not agree' };
const gives = (outcome: FindingOutcome) => GIVES[outcome] ?? 'that it cannot be said from these papers';

/**
 * `holds`: whether the basis is borne out; null when no program can tell. A basis that cannot be told never
 * settles anything, whatever the rule gives.
 */
export function settle({ first, says, outcome, holds, why }: { first: FindingOutcome; says: FindingOutcome; outcome: FindingOutcome; holds: boolean | null; why: string }): { answer: RecheckAnswer; because: string } {
  const same = (a: FindingOutcome, b: FindingOutcome) => a === b || (!isDecided(a) && !isDecided(b));
  if (holds === null) return { answer: 'CANNOT_BE_SETTLED', because: why };
  if (same(outcome, says)) return { answer: 'AGREES_WITH_OFFICER', because: `${why} Worked out again, the rule says ${gives(outcome)}.` };
  if (same(outcome, first) && (isDecided(first) || !holds)) return { answer: 'RESULT_STANDS', because: `${why} Worked out again, the rule still says ${gives(outcome)}.` };
  return {
    answer: 'CANNOT_BE_SETTLED',
    because: isDecided(outcome) ? `${why} Worked out again, the rule says ${gives(outcome)}. That is neither the first result nor what the officer says.` : `${why} The rule cannot decide this from these papers.`,
  };
}

interface Applied { files: Original[]; corrections: FileCorrection[]; authority: AuthorityState | null; holds: boolean | null; why: string; steps: Step[]; nextStep?: string }

const ASK = {
  [INVOICE_TOTAL_RULE.id]: 'A written confirmation from the supplier with the number, the revision and the total of the invoice would allow a check. Ask for it, add it to the case and compare it.',
} as Record<string, string>;
const ASK_BANK = 'A statement from the bank for the whole period would allow a check. Ask for it, add it to the case and compare it.';

function applyBasis(basis: AppliedBasis, before: Pick<Applied, 'files' | 'corrections' | 'authority'>, ruleId: string): Applied {
  const { files } = before;
  switch (basis.kind) {
    case 'VALUE_READ_WRONG': {
      const { correction, typed } = basis;
      const file = files.find(({ id }) => id === correction.evidenceFileId)!;
      const { reading, pages } = file.document!;
      const compared = compareWithPage(correction, pages.find(({ page }) => page === correction.place.page) ?? null, reading.seen.filter(({ field }) => field === correction.field));
      const holds = compared.state === 'MATCHES' ? true : compared.state === 'DOES_NOT_MATCH' ? false : null;
      const readings = [compared.text && `The text of the file says "${compared.text}".`, compared.picture && `The picture says "${compared.picture}".`].filter(Boolean).join(' ');
      return {
        ...before, corrections: holds ? [...before.corrections, correction] : before.corrections, holds,
        why: holds ? 'The value of the officer stands on the page.' : holds === false ? `The page does not say ${typed}.` : `It cannot be told from the page whether it says ${typed}.`,
        steps: [{ what: `${NAMES[correction.field]}: "${typed}" beside the page`, found: `${compared.because} ${readings}`.trim(), holds, places: [at(file, { kind: 'page', ...correction.place })] }],
        ...(holds === null && { nextStep: 'A second officer looks at the page. If it cannot be read for certain, get a better copy and compare again.' }),
      };
    }
    case 'OTHER_FILE': {
      const { file, place, authority } = basis;
      const isInvoice = ruleId === INVOICE_TOTAL_RULE.id;
      const named: SourcePlace = 'page' in place ? { kind: 'page', page: place.page, rect: null } : { kind: 'row', row: place.row, sheet: null, column: null };
      const unusable = (found: string, nextStep: string): Applied =>
        ({ ...before, holds: null, why: 'The rule could not use the file that was named.', nextStep, steps: [{ what: `The other file, ${file.name}`, found, holds: null, places: [at(file, named)] }] });
      if (isInvoice ? !file.document : !file.statement) {
        return unusable(isInvoice ? 'This rule reads totals from PDF files only.' : 'This rule adds up statements saved as CSV files only.', 'Read the file yourself, and get the same paper in a form the rule can read.');
      }
      const sum = sumOf(file);
      if ('page' in place) {
        const pages = file.document!.reading.seen.filter(({ field }) => field === 'total').map((seen) => (seen.place as { page: number }).page);
        if (!pages.includes(place.page)) return unusable(`No total was read on page ${place.page}${pages.length ? `. One was read on page ${pages[0]}` : ''}.`, 'Look at the page yourself. Name the page on which the total stands, or get a better copy.');
      } else if (![...file.statement!.entries, ...file.statement!.seen].some(({ row }) => row === place.row)) {
        return unusable(`Nothing could be read in row ${place.row}.`, 'Open the file and name the row on which the value stands.');
      }
      return {
        ...before, files: isInvoice ? [files[0]!, file] : [...files, file], authority: isInvoice ? authority : before.authority, holds: true,
        why: isInvoice ? 'The invoice was compared with the file the officer named.' : 'The file the officer named was added up together with the statements.',
        steps: [{ what: `The other file, ${file.name}`, found: sum.text, holds: sum.value === null ? null : true, places: [at(file, sum.place ?? named)] }],
      };
    }
    case 'RULE_DOES_NOT_FIT':
      // Which requirement holds is known only after the rule has run.
      return { ...before, holds: true, why: '', steps: [] };
    case 'CALCULATION': {
      const done = checkCalculation(basis.calculation);
      if (!done.ok) throw new RecheckBrokeOff(done.problem);
      const { steps, says, holds, numbers } = done;
      const known = files.map(sumOf).filter(({ value }) => value !== null).map(({ text }) => text.replace(/^[A-Z]{3} /, '').replace(/\.00$/, ''));
      const missing = [...new Set(numbers)].filter((number) => !known.includes(number.replace(/\.00$/, '')));
      return {
        ...before, holds, why: holds ? `The calculation is right: ${says}. It does not change which sums the rule compares.` : `${says}.`,
        steps: [
          { what: 'The calculation of the officer', found: [...steps, ...(holds ? [] : [says])].join('; '), holds, places: [] },
          ...(missing.length ? [{ what: 'Its numbers beside the sums that are compared', found: `Not among these sums: ${missing.join('; ')}`, holds: null, places: [] }] : []),
        ],
      };
    }
    case 'OUTSIDE_KNOWLEDGE':
      return {
        ...before, holds: null, why: 'This is not in the papers of the case, so it cannot be checked here. It is kept as the statement of the officer.', nextStep: ASK[ruleId] ?? ASK_BANK,
        steps: [{ what: 'What the officer knows from outside the case', found: 'It cannot be checked from these files.', holds: null, places: [] }],
      };
  }
}

export interface RecheckInput {
  ruleId: string;
  first: FindingOutcome;
  says: FindingOutcome;
  files: Original[];
  /** What the contested result itself rested on. */
  corrections: FileCorrection[];
  authority: AuthorityState | null;
  rounding?: Rounding;
  basis: AppliedBasis;
}

export function recheck(input: RecheckInput): Recheck & { files: Original[]; operation: string | null } {
  const { ruleId, first, says, rounding, basis } = input;
  const used = applyBasis(basis, input, ruleId);
  const { outcome, reasons, operation } = runRule(ruleId, used.files, used.corrections, used.authority, rounding);
  const requirements = checkRequirements(ruleId, reasons);
  if (basis.kind === 'RULE_DOES_NOT_FIT') {
    const chosen = requirements.find(({ id }) => id === basis.requirement)!;
    used.holds = chosen.broken.length > 0;
    used.why = used.holds ? `The requirement "${chosen.name}" is not met.` : `The requirement "${chosen.name}" is met.`;
  }
  const { answer, because } = settle({ first, says, outcome, holds: used.holds, why: used.why });
  const textOf = ({ text, from }: Rule['reasons'][number]) => (from ? `${from.name}: ${text}` : text);
  const all = [...new Map([...input.files, ...used.files, ...(basis.kind === 'OTHER_FILE' ? [basis.file] : [])].map((file) => [file.id, file])).values()];
  return {
    answer, outcome, because, files: used.files, operation,
    steps: [
      { what: 'The original files', found: 'The fingerprint of each is the one it was received with. They were read again from the start.', holds: true, places: all.map((file) => at(file, null)) },
      ...used.files.map((file): Step => {
        const { text, value, place } = sumOf(file);
        return { what: `Read again in ${file.name}`, found: text, holds: value === null ? null : true, places: [at(file, place)] };
      }),
      ...used.steps,
      ...requirements.map(({ name, broken }): Step => ({
        what: name, found: broken.length ? broken.map(textOf).join(' ') : 'Yes.', holds: broken.length ? (broken.every(({ code }) => /_DIFFERENT$|_GAP$|MISSING$|^OTHER_MEANING$|^NOT_AN_INVOICE$/.test(code)) ? false : null) : true, places: [],
      })),
      ...(operation ? [{ what: 'The calculation of the rule', found: operation, holds: isDecided(outcome) ? outcome === 'SUPPORTED' : null, places: [] }] : []),
    ],
    missing: reasons.map(textOf),
    nextStep: used.nextStep ?? (answer === 'AGREES_WITH_OFFICER'
      ? 'Open each place and look at it yourself. Then decide on the results, with your reason.'
      : answer === 'RESULT_STANDS'
        ? 'A second officer looks at both views. If another value is right, name the page on which it stands.'
        : isDecided(outcome) ? 'A second officer looks at both views and at each place.' : stepFor(outcome, reasons.map(({ code }) => code))),
  };
}
