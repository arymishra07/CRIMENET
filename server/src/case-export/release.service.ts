/**
 * Packages released to public prosecutors: by name, for a stated time, with a reason. A prosecutor has no other way into
 * a case. The rules of the export hold at every opening, and the bytes have to be those that were released.
 */
import { createHash } from 'node:crypto';
import { audit } from '../audit/audit.service.js';
import { assertMayStill } from '../auth/own-work.js';
import type { PackageRelease } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { loadProtection } from '../sensitive/protected-text.js';
import { downloadAsBuffer } from '../storage/object-store.js';
import { AppError } from '../types/app-error.js';
import { cleaner } from './clean-text.js';
import { exportOf, whyNobody } from './export-approval.service.js';
import { isRoutine } from './package-build.js';
import type { CaseReleases, ReleaseBody, ReleasedPackageView } from './release.schemas.js';

const CLOSED = 'This package may no longer be opened. Ask the officer who released it for a new one.';
const sha256Of = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Ids and steps only. The reason stays with the release. */
const note = (release: Pick<PackageRelease, 'id' | 'caseId' | 'exportId' | 'releasedToId'>, userId: string, step: string, outcome: 'SUCCESS' | 'DENIED' | 'ERROR' = 'SUCCESS') =>
  audit.record({
    action: 'EXPORT', actorType: 'USER', outcome, userId, caseId: release.caseId, resourceType: 'PackageRelease', resourceId: release.id,
    metadata: { step, exportId: release.exportId, releasedToId: release.releasedToId },
  });

const namesOf = async (ids: Array<string | null>) => {
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(ids.filter((id) => id !== null))] } }, select: { id: true, name: true } });
  return (id: string) => people.find((person) => person.id === id)?.name ?? 'Unknown';
};

/** The route has checked that the officer leads the station of this case. */
export async function releasePackage(caseId: string, exportId: string, officerId: string, body: ReleaseBody): Promise<{ id: string }> {
  const record = await exportOf(caseId, exportId);
  const problem = whyNobody(record, await isRoutine(caseId), await loadProtection(caseId));
  if (problem) throw AppError.conflict(409, problem);
  const packageSha256 = sha256Of(await downloadAsBuffer(record.storageKey!));

  const release = await prisma.$transaction(async (tx) => {
    await assertMayStill(tx, officerId, 'packageRelease', 'write');
    const prosecutor = await tx.user.findFirst({ where: { id: body.prosecutorId, role: 'PROSECUTOR', banned: { not: true } }, select: { id: true } });
    if (!prosecutor) throw AppError.badRequest(400, 'Choose a public prosecutor with an active account.');
    return tx.packageRelease.create({
      data: { caseId, exportId, packageSha256, releasedToId: prosecutor.id, releasedById: officerId, reason: body.reason, releasedAt: new Date(), expiresAt: new Date(body.until) },
    });
  });
  await note(release, officerId, 'release');
  return { id: release.id };
}

export async function withdrawRelease(caseId: string, releaseId: string, officerId: string, reason: string): Promise<void> {
  const release = await prisma.packageRelease.findFirst({ where: { id: releaseId, caseId } });
  if (!release) throw AppError.notFound(404, 'No release with this ID in this case.');
  const { count } = await prisma.packageRelease.updateMany({
    where: { id: releaseId, withdrawnAt: null }, data: { withdrawnAt: new Date(), withdrawnById: officerId, withdrawnReason: reason },
  });
  if (count !== 1) throw AppError.conflict(409, 'This release was withdrawn already.');
  await note(release, officerId, 'release withdrawn');
}

export async function releasesOf(caseId: string): Promise<CaseReleases> {
  const [releases, prosecutors, protection] = await Promise.all([
    prisma.packageRelease.findMany({ where: { caseId }, orderBy: { releasedAt: 'desc' }, take: 100 }),
    prisma.user.findMany({ where: { role: 'PROSECUTOR', banned: { not: true } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    loadProtection(caseId),
  ]);
  const nameOf = await namesOf(releases.flatMap((one) => [one.releasedToId, one.releasedById, one.withdrawnById]));
  const clean = cleaner(protection);
  const now = new Date();
  return {
    prosecutors,
    releases: releases.map((one) => ({
      id: one.id, exportId: one.exportId, releasedTo: nameOf(one.releasedToId), releasedBy: nameOf(one.releasedById),
      releasedAt: one.releasedAt.toISOString(), until: one.expiresAt.toISOString(), reason: clean(one.reason), sha256: one.packageSha256,
      withdrawnBy: one.withdrawnById && nameOf(one.withdrawnById), withdrawnReason: one.withdrawnReason && clean(one.withdrawnReason),
      open: !one.withdrawnAt && one.expiresAt > now,
    })),
  };
}

/** What is released to this prosecutor now. A release that ended or was withdrawn is not listed. */
export async function releasedTo(prosecutorId: string): Promise<ReleasedPackageView[]> {
  const releases = await prisma.packageRelease.findMany({
    where: { releasedToId: prosecutorId, withdrawnAt: null, expiresAt: { gt: new Date() } }, orderBy: { releasedAt: 'desc' },
    include: { export: { include: { case: { select: { firNumber: true, firYear: true } } } } },
  });
  const nameOf = await namesOf(releases.map((one) => one.releasedById));
  return Promise.all(releases.map(async (one) => {
    const protection = await loadProtection(one.caseId);
    const { firNumber, firYear } = one.export.case;
    return {
      id: one.id, caseNumber: `${firNumber}/${firYear}`, releasedBy: nameOf(one.releasedById), releasedAt: one.releasedAt.toISOString(),
      until: one.expiresAt.toISOString(), reason: cleaner(protection)(one.reason), sha256: one.packageSha256,
      canOpen: whyNobody(one.export, await isRoutine(one.caseId), protection) === null,
    };
  }));
}

/** The bytes for the prosecutor they were released to. The opening is on record before they leave. */
export async function openReleased(releaseId: string, prosecutorId: string): Promise<{ bytes: Buffer; sha256: string; caseId: string }> {
  // The same answer for an id that does not exist and for a release to somebody else.
  const release = await prisma.packageRelease.findFirst({ where: { id: releaseId, releasedToId: prosecutorId }, include: { export: true } });
  if (!release) throw AppError.notFound(404, 'No package with this ID was released to you.');
  const { caseId } = release;
  const refuse = async (message: string, outcome: 'DENIED' | 'ERROR' = 'DENIED') => {
    await note(release, prosecutorId, 'opened by the prosecutor', outcome);
    return AppError.conflict(409, message);
  };
  if (release.withdrawnAt) throw await refuse('This release was withdrawn.');
  if (release.expiresAt <= new Date()) throw await refuse('The time this package was released for is over.');
  if (whyNobody(release.export, await isRoutine(caseId), await loadProtection(caseId))) throw await refuse(CLOSED);

  const bytes = await downloadAsBuffer(release.export.storageKey!);
  const sha256 = sha256Of(bytes);
  if (sha256 !== release.packageSha256) throw await refuse('The stored package no longer matches the fingerprint it was released with. It was not handed out.', 'ERROR');
  await note(release, prosecutorId, 'opened by the prosecutor');
  return { bytes, sha256, caseId };
}
