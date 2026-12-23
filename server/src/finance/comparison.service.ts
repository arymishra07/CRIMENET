/** Runs one financial comparison for a case and keeps the result with its sources and its calculation. */
import type { Prisma } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { correctedTopic, loadCorrections } from '../provenance/corrections.js';
import { recordFailedRun, type NewFinding } from '../provenance/check-run.service.js';
import { AppError } from '../types/app-error.js';
import { authorityOf } from './authority.service.js';
import { withCorrections, type NamedPlace } from './correct-value.js';
import type { DocumentReading, Rounding } from './document-reader.js';
import { COMPARISON_METHOD, recordOn, runNow } from './finance-run.js';
import { compareInvoiceTotal, INVOICE_TOTAL_RULE, type Reason } from './invoice-total.rule.js';
import { openFile, readPaper, readStatementFile, totalKind } from './paper.service.js';
import { reconcile, STATEMENT_BALANCE_RULE, type RowRef } from './statement-balance.rule.js';

export interface ComparisonDone { findingId: string; replayed: boolean }

/** What the outcome rests on: the source it speaks for or against, or only part of the picture. */
const ROLE = { SUPPORTED: 'SUPPORTS', CONTRADICTED: 'CONTRADICTS', INCONCLUSIVE: 'CONTEXT', UNVERIFIED: 'CONTEXT', NOT_APPLICABLE: 'CONTEXT' } as const;

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;

/** A failure of the machine is recorded as one. A refusal, such as a locked file, is only answered. */
async function orFailed<T>(run: { caseId: string; topic: string; ruleVersion: string; evidenceVersionIds: string[]; startedById: string; startedAt: Date }, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AppError) throw error;
    const { ruleVersion, ...info } = run;
    await recordFailedRun({ ...info, method: COMPARISON_METHOD, methodVersion: ruleVersion }, 'A file could not be read from the store, or the comparison broke off.');
    throw AppError.serviceUnavailable(503, 'The comparison broke off. It says nothing about the files. Try again later.');
  }
}

const findingOf = async (caseId: string, { id: runId, replayed }: { id: string; replayed: boolean }): Promise<ComparisonDone> =>
  ({ findingId: (await prisma.finding.findFirstOrThrow({ where: { caseId, runId }, select: { id: true } })).id, replayed });

interface InvoiceTotalInput { caseId: string; invoiceFileId: string; sourceFileId: string; rounding?: Rounding; officerId: string }

/**
 * As read, and then once more with the corrections of officers that stand and were not refused. The second result
 * is kept on a topic of its own, so neither takes the place of the other.
 */
export async function checkInvoiceTotal(input: InvoiceTotalInput): Promise<ComparisonDone> {
  const asRead = await compareTotals(input);
  await compareTotals(input, asRead.findingId);
  return asRead;
}

async function compareTotals(input: InvoiceTotalInput): Promise<ComparisonDone>;
async function compareTotals(input: InvoiceTotalInput, asReadId: string): Promise<ComparisonDone | null>;
async function compareTotals(input: InvoiceTotalInput, asReadId?: string): Promise<ComparisonDone | null> {
  const { caseId, invoiceFileId, sourceFileId, rounding, officerId } = input;
  const corrections = asReadId ? [...(await loadCorrections(caseId)).values()]
    .filter((one) => [invoiceFileId, sourceFileId].includes(one.evidenceFileId) && one.standing === 'STANDS' && one.secondOfficer !== 'REFUSED') : [];
  if (asReadId && corrections.length === 0) return null;
  const plain = `invoice-total:${invoiceFileId}:${sourceFileId}`;
  const run = {
    caseId, topic: asReadId ? correctedTopic(plain) : plain, ruleVersion: INVOICE_TOTAL_RULE.version,
    evidenceVersionIds: [invoiceFileId, sourceFileId], startedById: officerId, startedAt: new Date(),
  };
  return orFailed(run, async () => {
    const now = await runNow(caseId, run.topic);
    // Both, before a value of either is kept.
    for (const id of [invoiceFileId, sourceFileId]) await openFile(caseId, id);
    const invoice = await readPaper(caseId, invoiceFileId, officerId);
    const source = await readPaper(caseId, sourceFileId, officerId);
    const authority = await authorityOf(caseId, sourceFileId);
    const asRead = asReadId && await prisma.finding.findUniqueOrThrow({ where: { id: asReadId }, select: { id: true, outcome: true } });
    const corrected = ({ reading, pages }: typeof invoice, fileId: string): DocumentReading => {
      const own = corrections.filter(({ evidenceFileId }) => evidenceFileId === fileId);
      return own.length === 0 ? reading : withCorrections(reading, own.map(({ field, corrected: value, locator }) => ({ field, value, place: locator as NamedPlace })), pages);
    };
    const [first, second] = [corrected(invoice, invoiceFileId), corrected(source, sourceFileId)];
    const { outcome, ...detail } = compareInvoiceTotal({ invoice: first, source: second, authority: authority?.state ?? null, rounding });

    const [invoiceClaim, sourceClaim] = [invoice.claims[totalKind(invoice.reading)]!, source.claims[totalKind(source.reading)]!];
    const { issuer, issuerTaxId, invoiceId, revision, currency, taxScope } = first;
    const finding: NewFinding = {
      id: crypto.randomUUID(), ruleId: INVOICE_TOTAL_RULE.id, outcome,
      scope: { checked: 'invoice_total', issuer, issuerTaxId, invoiceId, revision, currency, taxScope },
      detail: json({
        rule: INVOICE_TOTAL_RULE, ...detail, roundingChosen: rounding ?? null, authority: authority && { ...authority, claimId: undefined },
        ...(asRead && { asRead: { findingId: asRead.id, outcome: asRead.outcome } }),
      }),
      sources: [
        { role: 'SUBJECT', claimId: invoiceClaim }, { role: ROLE[outcome], claimId: sourceClaim },
        ...(authority ? [{ role: 'CONTEXT' as const, claimId: authority.claimId }] : []),
        ...corrections.map(({ id }) => ({ role: 'CONTEXT' as const, claimId: id })),
      ],
    };
    const basis = [invoiceClaim, sourceClaim, authority?.claimId ?? null, rounding ?? null, ...(asReadId ? [asReadId, ...corrections.map(({ id }) => id)] : [])];
    return findingOf(caseId, await recordOn(now, { ...run, method: COMPARISON_METHOD, policyVersion: `rounding:${detail.rounding ?? 'not stated'}`, basis }, { findings: [finding] }));
  });
}

export async function checkStatementBalance(input: { caseId: string; fileIds: string[]; officerId: string }): Promise<ComparisonDone> {
  const { caseId, officerId } = input;
  // The same file named twice is one statement.
  const fileIds = [...new Set(input.fileIds)].sort();
  const run = {
    caseId, topic: `statement-balance:${fileIds.join(':')}`, ruleVersion: STATEMENT_BALANCE_RULE.version,
    evidenceVersionIds: fileIds, startedById: officerId, startedAt: new Date(),
  };
  return orFailed(run, async () => {
    const now = await runNow(caseId, run.topic);
    const papers: Awaited<ReturnType<typeof readStatementFile>>[] = [];
    for (const id of fileIds) papers.push(await readStatementFile(caseId, id, officerId));
    const { outcome, closingFile, repeated, balanceJumps, reasons, ...detail } = reconcile(papers.map(({ reading }) => reading));

    const inFile = ({ file, row }: RowRef) => ({ evidenceFileId: fileIds[file]!, row });
    const named = reasons.map(({ file, ...reason }: Reason) => ({ ...reason, ...(file !== undefined && { evidenceFileId: fileIds[file] }) }));
    const { account, currency } = papers[0]!.reading;
    const finding: NewFinding = {
      id: crypto.randomUUID(), ruleId: STATEMENT_BALANCE_RULE.id, outcome,
      scope: json({ checked: 'closing_balance', account, currency, periods: papers.map(({ reading: { from, to } }) => ({ from, to })) }),
      detail: json({
        rule: STATEMENT_BALANCE_RULE, rounding: 'EXACT', reasons: named, ...detail,
        repeated: repeated.map(({ sameAs, ...row }) => ({ ...inFile(row), sameAs: inFile(sameAs) })), balanceJumps: balanceJumps.map(inFile),
      }),
      sources: [
        { role: 'SUBJECT', claimId: papers[closingFile]!.claims.closing_balance! },
        ...papers.map(({ claims }) => ({ role: ROLE[outcome], claimId: claims.opening_balance_and_entries! })),
      ],
    };
    const basis = papers.map(({ claims }) => claims);
    return findingOf(caseId, await recordOn(now, { ...run, method: COMPARISON_METHOD, policyVersion: 'rounding:EXACT', basis }, { findings: [finding] }));
  });
}
