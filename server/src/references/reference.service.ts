/** Answers of agencies that an officer brings in, and comparisons with them. No agency is asked from here. */
import { env } from '../env.js';
import { signaturesNow } from '../evidence/pdf-signatures.js';
import { findRect, type WordPlace } from '../evidence/source-place.js';
import { pagesText, unreadPages } from '../evidence/unread-pages.js';
import { recordOn, runNow } from '../finance/finance-run.js';
import { openFile } from '../finance/paper.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import type { NewClaim, NewFinding, NewObservation } from '../provenance/check-run.service.js';
import type { SourcePlace } from '../provenance/source-locator.js';
import { maskForCase } from '../sensitive/protected-text.js';
import { AppError } from '../types/app-error.js';
import { compareField, LIMITS, plainField, plainValue, REASONS, REFERENCE_RULE, standingOf, type ReasonCode } from './reference.rule.js';
import type { ReferenceBody, ReferenceCheckBody, ReferenceView } from './reference.schemas.js';

export const REFERENCE_METHOD = 'authorised-reference';
export const REFERENCE_CHECK_METHOD = 'authorised-reference-check';
const TOPIC = 'authorised-reference:';

type Field = ReferenceBody['covers'][number];
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
/** A value that was not found may stand on a page nobody could read. */
const textOf = (code: ReasonCode, unread: number[] = []) =>
  unread.length && (code === 'NOT_IN_FILE' || code === 'NOT_IN_REFERENCE') ? `${REASONS[code]} It may stand on ${pagesText(unread)}, which could not be read.` : REASONS[code];
const bySources = { SUPPORTED: 'SUPPORTS', CONTRADICTED: 'CONTRADICTS' } as const;

function assertOnce(fields: Field[]): void {
  const names = fields.map(({ field }) => plainField(field));
  if (names.some((name) => !name) || new Set(names).size !== names.length) throw AppError.badRequest(400, 'Name each field once, in letters or digits.');
}

/** Where each value stands in the text of the file. A value that is not found is kept as typed, and says so. */
async function placeFields(evidenceFileId: string, fields: Field[]): Promise<Array<Field & { found: boolean; place: SourcePlace | null }>> {
  const pages = await prisma.evidencePage.findMany({ where: { evidenceFileId }, orderBy: { page: 'asc' } });
  return fields.map((field) => {
    const wanted = plainValue(field.value);
    const isIn = (words: WordPlace[]) => {
      // Whole words only: a number is not found inside a longer one.
      const parts = words.map(({ text }) => plainValue(text));
      const length = field.value.split(/\s+/).length;
      return parts.some((_, i) => plainValue(parts.slice(i, i + length).join(' ')).replace(/^[("'\[]+|[)"'\].,;:]+$/g, '') === wanted);
    };
    const page = pages.find((one) => (field.page === undefined || field.page === one.page) && isIn(one.words as unknown as WordPlace[]));
    if (!page) return { ...field, found: false, place: field.page ? { kind: 'page', page: field.page, rect: null } : null };
    const { page: number, width, height, rotation } = page;
    const rect = findRect(page.words as unknown as WordPlace[], field.value);
    return { ...field, found: true, place: { kind: 'page', page: number, rect, ...(rect && { pageWidth: width, pageHeight: height, rotation, units: 'pt' as const, origin: 'top-left' as const }) } };
  });
}

const observed = (evidenceVersionId: string, kind: string, { value, place }: { value: string; place: SourcePlace | null }): NewObservation =>
  ({ id: crypto.randomUUID(), evidenceVersionId, kind, rawValue: value, normalizedValue: plainValue(value), place });

export async function recordReference(caseId: string, body: ReferenceBody, officerId: string): Promise<ReferenceView> {
  const { evidenceFileId, covers, statedSha256, ...source } = body;
  assertOnce(covers);
  const startedAt = new Date();
  const topic = `${TOPIC}${evidenceFileId}`;
  const now = await runNow(caseId, topic);
  const file = await openFile(caseId, evidenceFileId);
  if (statedSha256 && statedSha256.toLowerCase() !== file.sha256Hash.toLowerCase()) {
    throw AppError.conflict(409, 'The stored file is not the one the agency described: its fingerprint is another. Nothing was recorded.');
  }
  const { name: recordedBy } = await prisma.user.findUniqueOrThrow({ where: { id: officerId }, select: { name: true } });
  const fields = await placeFields(evidenceFileId, covers);

  const origin = observed(evidenceFileId, 'authorised_reference', { value: source.receivedHow, place: null });
  const seen = fields.map((field) => observed(evidenceFileId, 'reference_field', field));
  const claims: NewClaim[] = [
    { id: crypto.randomUUID(), kind: 'authorised_reference', scope: { ...source, hashStatedByAgency: Boolean(statedSha256), recordedBy }, normalizedValue: file.sha256Hash, observationIds: [origin.id] },
    ...fields.map(({ field, value, found, place }, i) => ({
      id: crypto.randomUUID(), kind: 'reference_field', scope: { field, value, found, page: place?.kind === 'page' ? place.page : null }, normalizedValue: plainValue(value), observationIds: [seen[i]!.id],
    })),
  ];
  await recordOn(now, {
    caseId, topic, method: REFERENCE_METHOD, ruleVersion: REFERENCE_RULE.version, basis: [source, statedSha256 ?? null, fields, officerId],
    evidenceVersionIds: [evidenceFileId], startedAt, startedById: officerId,
  }, { observations: [origin, ...seen], claims });
  return (await listReferences(caseId)).find((reference) => reference.evidenceFileId === evidenceFileId)!;
}

async function currentReferences(caseId: string, evidenceFileId?: string) {
  const runs = await prisma.checkRun.findMany({
    where: { caseId, status: 'COMPLETED', topic: evidenceFileId ? `${TOPIC}${evidenceFileId}` : { startsWith: TOPIC } },
    orderBy: [{ topic: 'asc' }, { version: 'desc' }], distinct: ['topic'],
    select: { topic: true, finishedAt: true, claims: { select: { id: true, kind: true, scope: true, normalizedValue: true }, orderBy: { id: 'asc' } } },
  });
  return runs.map(({ topic, finishedAt, claims }) => ({
    evidenceFileId: topic.slice(TOPIC.length), finishedAt,
    source: claims.find(({ kind }) => kind === 'authorised_reference')!,
    fields: claims.filter(({ kind }) => kind === 'reference_field').map(({ id, scope }) => ({ id, ...(scope as { field: string; value: string; found: boolean; page: number | null }) })),
  }));
}

export async function listReferences(caseId: string): Promise<ReferenceView[]> {
  const references = await currentReferences(caseId);
  const files = await prisma.evidenceFile.findMany({ where: { caseId, id: { in: references.map((one) => one.evidenceFileId) } }, select: { id: true, originalFileName: true } });
  const views = references.map(({ evidenceFileId, finishedAt, source, fields }): ReferenceView => ({
    ...(source.scope as Omit<ReferenceView, 'evidenceFileId' | 'fileName' | 'sha256' | 'recordedAt' | 'covers'>),
    evidenceFileId, fileName: files.find((file) => file.id === evidenceFileId)?.originalFileName ?? 'Unknown file', sha256: source.normalizedValue!, recordedAt: finishedAt.toISOString(),
    covers: fields.map(({ field, value, page, found }) => ({ field, value, page, foundInFile: found })).sort((a, b) => (a.field < b.field ? -1 : 1)),
  }));
  return maskForCase(caseId, views);
}

/** One finding for each field, so that "not covered" can never be read as part of a match. */
export async function checkAgainstReference(caseId: string, body: ReferenceCheckBody, officerId: string): Promise<{ runId: string; replayed: boolean }> {
  const { referenceFileId, subjectFileId } = body;
  assertOnce(body.fields);
  const startedAt = new Date();
  const topic = `reference-check:${subjectFileId}:${referenceFileId}`;
  const now = await runNow(caseId, topic);
  await openFile(caseId, subjectFileId, { spokenOf: true });
  const file = await openFile(caseId, referenceFileId);
  const [reference] = await currentReferences(caseId, referenceFileId);
  if (!reference) throw AppError.conflict(409, 'This file is not recorded as an authorised reference. Record first who authorised it and what it covers.');

  // Asked for now and not taken from an earlier reading: the list of approved issuers or of cancelled certificates may have changed.
  const report = await signaturesNow(file);
  const standing = standingOf(report, env.NODE_ENV !== 'production');
  const fields = await placeFields(subjectFileId, body.fields);
  const unread = await unreadPages({ id: { in: [subjectFileId, referenceFileId] } });
  const { agency, authorisedBy, authorityReference } = reference.source.scope as unknown as ReferenceView;

  const observations = fields.map((field) => observed(subjectFileId, 'field_of_file', field));
  const findings = fields.map((field, i): NewFinding => {
    const covered = reference.fields.find((one) => plainField(one.field) === plainField(field.field)) ?? null;
    const { outcome, reasons, ...result } = compareField(field, covered, standing);
    return {
      id: crypto.randomUUID(), ruleId: REFERENCE_RULE.id, outcome, scope: { field: field.field },
      detail: json({
        rule: REFERENCE_RULE, ...result, value: field.value, referenceValue: covered?.value ?? null, reasons: reasons.map((code) => ({ code, text: textOf(code, unread.get(code === 'NOT_IN_REFERENCE' ? referenceFileId : subjectFileId)) })),
        reference: { evidenceFileId: referenceFileId, agency, authorisedBy, authorityReference, signer: standing.signer, test: standing.test }, limits: LIMITS,
      }),
      sources: [
        { role: 'SUBJECT', observationId: observations[i]!.id },
        { role: outcome in bySources ? bySources[outcome as keyof typeof bySources] : 'CONTEXT', claimId: covered?.id ?? reference.source.id },
      ],
    };
  });
  const basis = [reference.source.id, reference.fields.map(({ id }) => id), fields, standing, report?.trustData.sha256 ?? null, ...(unread.size ? [[...unread]] : [])];
  const { id: runId, replayed } = await recordOn(now, {
    caseId, topic, method: REFERENCE_CHECK_METHOD, ruleVersion: REFERENCE_RULE.version, basis, evidenceVersionIds: [subjectFileId, referenceFileId], startedAt, startedById: officerId,
  }, { observations, findings });
  return { runId, replayed };
}
