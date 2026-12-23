/**
 * One person, assembled only from records tied to cases the user may read.
 *
 * Ownership and association rows carry no case of their own. A row with source evidence follows
 * that evidence's case. A row without one is shown only to a user who can read every case the
 * person is in, because it cannot be attributed to any narrower set.
 *
 * Dates are sent as ISO strings.
 */
import { z } from 'zod';
import prisma from '../lib/db.js';
import { recordsBehind } from '../entity-resolution/decided-pairs.js';
import { SCORE_BASIS } from '../entity-resolution/resolution-confidence.js';
import { loadProtection } from '../sensitive/protected-text.js';
import { notToBeNamed, readableCaseIds, REDACTED, type CaseScope } from './people.access.js';

const LIMIT = 200;

const snapshotSchema = z.object({
  fullName: z.string().nullish(),
  isMinor: z.boolean().nullish(),
  caseLinks: z.array(z.object({ caseId: z.string(), sensitivity: z.string().nullish() })).default([]),
});

export type ProfileResult =
  | { kind: 'ok'; profile: Record<string, unknown> }
  | { kind: 'missing' }
  | { kind: 'denied' };

export async function getProfile(id: string, scope: CaseScope, unmaskedIds: string[]): Promise<ProfileResult> {
  const person = await prisma.person.findUnique({
    where: { id },
    select: {
      id: true,
      fullName: true,
      aliases: true,
      dateOfBirth: true,
      gender: true,
      isMinor: true,
      status: true,
      identitySource: true,
      caseLinks: {
        select: {
          id: true,
          caseId: true,
          role: true,
          sensitivity: true,
          case: {
            select: {
              firNumber: true,
              firYear: true,
              offenseType: true,
              status: true,
              classification: true,
              policeStation: { select: { name: true } },
            },
          },
        },
      },
    },
  });
  if (!person) return { kind: 'missing' };

  const readableLinks = await readableCaseIds(scope, person.caseLinks.map((link) => link.caseId));
  if (readableLinks.size === 0) return { kind: 'denied' };
  const readsEveryCase = person.caseLinks.every((link) => readableLinks.has(link.caseId));

  const eitherSide = { OR: [{ personAId: id }, { personBId: id }] };
  const [ownerships, associations, sightings, faces, merges] = await Promise.all([
    prisma.ownership.findMany({
      where: { personId: id },
      include: {
        phone: { include: { deviceHistory: { orderBy: { lastSeen: 'desc' } } } },
        vehicle: true,
        bankAccount: { include: { paymentHandles: true } },
        sourceEvidence: { select: { caseId: true } },
      },
    }),
    prisma.familyOrAssociate.findMany({
      where: eitherSide,
      include: { sourceEvidence: { select: { caseId: true } } },
    }),
    prisma.coOccurrence.findMany({
      where: { ...eitherSide, case: scope },
      orderBy: { occurredAt: 'desc' },
      take: LIMIT,
    }),
    prisma.faceEmbedding.findMany({
      where: { personId: id, status: { not: 'REJECTED' }, evidenceFile: { case: scope } },
      select: {
        id: true,
        status: true,
        sourceKind: true,
        detectorConfidence: true,
        qualityScore: true,
        restored: true,
        createdAt: true,
        evidenceFile: { select: { id: true, caseId: true, originalFileName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: LIMIT,
    }),
    prisma.personMerge.findMany({
      where: { OR: [{ targetId: id }, { sourceId: id }] },
      include: {
        mergedBy: { select: { name: true } },
        sourcePerson: { select: { fullName: true, isMinor: true } },
        targetPerson: { select: { fullName: true, isMinor: true } },
      },
      orderBy: { mergedAt: 'desc' },
    }),
  ]);

  // What the files actually wrote, also under records since merged into this one.
  const readings = await prisma.personNameReading.findMany({
    where: { personId: { in: [...(await recordsBehind(prisma, [id])).keys()] }, evidenceFile: { case: scope } },
    include: { evidenceFile: { select: { originalFileName: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: LIMIT,
  });

  const snapshots = new Map(
    merges.map((merge) => {
      const parsed = snapshotSchema.safeParse(merge.sourceSnapshot);
      return [merge.id, parsed.success ? parsed.data : null];
    }),
  );

  const readable = await readableCaseIds(scope, [
    ...[...ownerships, ...associations].flatMap((row) => (row.sourceEvidence ? [row.sourceEvidence.caseId] : [])),
    ...[...snapshots.values()].flatMap((snapshot) => snapshot?.caseLinks.map((link) => link.caseId) ?? []),
  ]);
  const rowVisible = (row: { sourceEvidence: { caseId: string } | null }): boolean =>
    row.sourceEvidence ? readable.has(row.sourceEvidence.caseId) : readsEveryCase;

  const visibleOwnerships = ownerships.filter(rowVisible);
  const visibleAssociations = associations.filter(rowVisible);

  // The other end of a relationship must itself be a person the user can see.
  const otherId = (row: { personAId: string; personBId: string }) =>
    row.personAId === id ? row.personBId : row.personAId;
  const otherIds = [...new Set([...visibleAssociations, ...sightings].map(otherId))].filter((other) => other !== id);
  const others = otherIds.length
    ? await prisma.person.findMany({
        where: { id: { in: otherIds }, caseLinks: { some: { case: scope } } },
        select: { id: true, fullName: true, isMinor: true, identitySource: true },
      })
    : [];

  const marked = await notToBeNamed([
    id,
    ...others.map((other) => other.id),
    ...merges.flatMap((merge) => [merge.sourceId, merge.targetId]),
  ]);
  const protectedPerson = (personId: string, isMinor: boolean) => isMinor || marked.has(personId);
  const redacted = (personId: string, isMinor: boolean) =>
    protectedPerson(personId, isMinor) && !unmaskedIds.includes(personId) && !unmaskedIds.includes(marked.get(personId) ?? personId);

  const hide = redacted(id, person.isMinor);
  // A file or a statement about this person can name another one, who is protected in that case.
  const masks = await Promise.all([...readableLinks].map(async (caseId) => (await loadProtection(caseId, unmaskedIds)).mask));
  const clean = (text: string) => masks.reduce((out, mask) => mask(out), text);
  const secret = <T extends string | null>(value: T) => (value === null ? value : hide ? REDACTED : (clean(value) as T));

  // Device history names its source evidence file, or "manual".
  const sourceIds = visibleOwnerships.flatMap((row) => row.phone?.deviceHistory.map((d) => d.source) ?? []);
  const readableSources = new Set(
    sourceIds.length
      ? (
          await prisma.evidenceFile.findMany({
            where: { id: { in: [...new Set(sourceIds)] }, case: scope },
            select: { id: true },
          })
        ).map((file) => file.id)
      : [],
  );

  const claim = (row: (typeof ownerships)[number]) => ({
    ownershipId: row.id,
    confirmed: row.confirmed,
    reliability: row.reliability,
    confidenceScore: row.confidenceScore,
  });

  const byOther = new Map(others.map((other) => [other.id, other]));
  const relative = (row: { personAId: string; personBId: string }) => {
    const other = byOther.get(otherId(row));
    if (!other) return null;
    return {
      id: other.id,
      fullName: redacted(other.id, other.isMinor) ? null : other.fullName,
      isRedacted: redacted(other.id, other.isMinor),
      identitySource: redacted(other.id, other.isMinor) ? null : (other.identitySource ?? null),
    };
  };

  const relationships = [
    ...visibleAssociations.map((row) => ({
      id: row.id,
      kind: row.associationType,
      person: relative(row),
      caseId: row.sourceEvidence?.caseId ?? null,
      occurredAt: null as string | null,
      reliability: row.reliability,
      confidenceScore: row.confidenceScore,
    })),
    ...sightings.map((row) => ({
      id: row.id,
      kind: 'CO_OCCURRENCE',
      person: relative(row),
      caseId: row.caseId,
      occurredAt: row.occurredAt.toISOString(),
      reliability: row.reliability,
      confidenceScore: row.confidenceScore,
    })),
  ].filter((row) => row.person !== null);

  const visibleMerges = merges.flatMap((merge) => {
    const snapshot = snapshots.get(merge.id) ?? null;
    const caseIds = snapshot?.caseLinks.map((link) => link.caseId) ?? [];
    const visible = caseIds.length ? caseIds.every((caseId) => readable.has(caseId)) : readsEveryCase;
    if (!visible) return [];
    const sourceSensitive = snapshot?.caseLinks.some((l) => l.sensitivity && l.sensitivity !== 'NONE') ?? false;
    const sourceHidden =
      redacted(merge.sourceId, merge.sourcePerson.isMinor || Boolean(snapshot?.isMinor)) ||
      (sourceSensitive && !unmaskedIds.includes(merge.sourceId));
    const targetHidden = redacted(merge.targetId, merge.targetPerson.isMinor);
    return [
      {
        id: merge.id,
        sourceId: merge.sourceId,
        targetId: merge.targetId,
        sourceName: sourceHidden ? null : (snapshot?.fullName ?? merge.sourcePerson.fullName),
        targetName: targetHidden ? null : merge.targetPerson.fullName,
        // Free text that can name either party.
        reason: merge.reason === null ? null : sourceHidden || targetHidden ? REDACTED : clean(merge.reason),
        mergedByName: merge.mergedBy.name,
        mergedAt: merge.mergedAt.toISOString(),
        undoneAt: merge.undoneAt?.toISOString() ?? null,
      },
    ];
  });

  return {
    kind: 'ok',
    profile: {
      id: person.id,
      fullName: hide ? null : person.fullName,
      aliases: hide ? [] : person.aliases,
      dateOfBirth: hide ? null : (person.dateOfBirth?.toISOString() ?? null),
      gender: person.gender,
      status: person.status,
      identitySource: person.identitySource,
      isMinor: person.isMinor,
      isProtected: protectedPerson(id, person.isMinor),
      isRedacted: hide,
      cases: person.caseLinks
        .filter((link) => readableLinks.has(link.caseId))
        .map((link) => ({
          // The entry of the person in the case, by which a mark is set.
          linkId: link.id,
          caseId: link.caseId,
          role: link.role,
          sensitivity: link.sensitivity,
          firNumber: link.case.firNumber,
          firYear: link.case.firYear,
          offenseType: link.case.offenseType,
          status: link.case.status,
          classification: link.case.classification,
          policeStation: link.case.policeStation.name,
        })),
      assets: {
        phones: visibleOwnerships.flatMap((row) =>
          row.phone
            ? [
                {
                  ...claim(row),
                  number: secret(row.phone.number),
                  carrier: row.phone.carrier,
                  devices: row.phone.deviceHistory
                    .filter((d) => readableSources.has(d.source) || (d.source === 'manual' && readsEveryCase))
                    .map((d) => ({
                      imei: secret(d.imei),
                      imsi: secret(d.imsi),
                      firstSeen: d.firstSeen.toISOString(),
                      lastSeen: d.lastSeen.toISOString(),
                    })),
                },
              ]
            : [],
        ),
        bankAccounts: visibleOwnerships.flatMap((row) =>
          row.bankAccount
            ? [
                {
                  ...claim(row),
                  bankName: row.bankAccount.bankName,
                  accountNumber: secret(row.bankAccount.accountNumber),
                  ifsc: row.bankAccount.ifsc,
                  holderName: secret(row.bankAccount.holderName),
                  paymentHandles: row.bankAccount.paymentHandles.map((handle) => secret(handle.vpa)),
                },
              ]
            : [],
        ),
        vehicles: visibleOwnerships.flatMap((row) =>
          row.vehicle
            ? [{ ...claim(row), plateNumber: secret(row.vehicle.plateNumber), vehicleType: row.vehicle.vehicleType }]
            : [],
        ),
      },
      relationships,
      scoreBasis: SCORE_BASIS,
      nameReadings: readings.map((reading) => ({
        id: reading.id,
        evidenceFileId: reading.evidenceFileId,
        fileName: secret(reading.evidenceFile.originalFileName),
        wording: secret(reading.wording),
        label: reading.label,
        role: reading.role,
        page: reading.page,
      })),
      faces: faces.map((face) => ({
        id: face.id,
        status: face.status,
        sourceKind: face.sourceKind,
        detectorConfidence: face.detectorConfidence,
        qualityScore: face.qualityScore,
        restored: face.restored,
        createdAt: face.createdAt.toISOString(),
        caseId: face.evidenceFile.caseId,
        evidenceFileId: face.evidenceFile.id,
        fileName: secret(face.evidenceFile.originalFileName),
      })),
      merges: visibleMerges,
    },
  };
}
