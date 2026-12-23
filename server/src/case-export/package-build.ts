/** Builds the signed package of one export record. Whether it may be built is decided before. */
import * as crypto from 'node:crypto';
import { PassThrough } from 'node:stream';
import { ZipArchive } from 'archiver';
import { audit } from '../audit/audit.service.js';
import { env } from '../env.js';
import { timesForExport } from '../evidence/times/times-for-export.js';
import type { CaseExport } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { loadProtection, type Protection } from '../sensitive/protected-text.js';
import { uploadStream } from '../storage/object-store.js';
import { AppError } from '../types/app-error.js';
import { logger } from '../utils/logger.js';
import { cleaner } from './clean-text.js';
import { REDACTION_VERSION } from './copy-words.js';
import { checksForExport } from './export-checks.service.js';
import { findingsForExport } from './export-findings.service.js';
import { buildExportManifest, COMPARISONS_ENTRY, type ExportOfficer } from './export-manifest.service.js';
import { generatePdfReport } from './export-pdf.service.js';
import { anchorManifest } from './package-anchor.js';
import { sha256OfText } from './package-entries.js';
import { planFiles } from './package-plan.js';

/** A case whose class cannot be read is treated as one that needs approval. */
export const isRoutine = async (caseId: string): Promise<boolean> =>
  (await prisma.case.findUnique({ where: { id: caseId }, select: { classification: true } }))?.classification === 'ROUTINE';

export const pickedFiles = (filters: unknown): string[] | null => {
  const ids = (filters as { evidenceIds?: string[] } | null)?.evidenceIds;
  return ids?.length ? ids : null;
};

async function officerOf(id: string): Promise<ExportOfficer> {
  const { policeStation, ...officer } = await prisma.user.findUniqueOrThrow({
    where: { id }, select: { id: true, name: true, role: true, policeStation: { select: { name: true } } },
  });
  return { ...officer, station: policeStation?.name ?? null };
}

/** Null when no key is set up, or when it cannot be used. The package then says that it is not signed. */
function sign(manifestJson: string): { signature: string; fingerprint: string } | null {
  if (!env.EXPORT_SIGNING_PRIVATE_KEY) return null;
  try {
    const privateKey = crypto.createPrivateKey({ key: Buffer.from(env.EXPORT_SIGNING_PRIVATE_KEY, 'base64'), format: 'der', type: 'pkcs8' });
    const spki = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }) as Buffer;
    return {
      signature: crypto.sign(undefined, Buffer.from(manifestJson, 'utf-8'), privateKey).toString('base64'),
      fingerprint: crypto.createHash('sha256').update(spki).digest('hex'),
    };
  } catch (err) {
    logger.error(err, '[case-export] failed to sign the manifest');
    return null;
  }
}

async function store(key: string, entries: Array<[name: string, content: string | Buffer]>): Promise<void> {
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const out = new PassThrough();
  const uploaded = uploadStream(key, out, 'application/zip');
  archive.pipe(out);
  archive.on('error', (err) => out.destroy(err));
  try {
    for (const [name, content] of entries) archive.append(content, { name });
    await archive.finalize();
  } catch (err) {
    out.destroy(err as Error);
    await uploaded.catch(() => {});
    throw err;
  }
  await uploaded;
}

async function build(record: CaseExport, protection: Protection): Promise<CaseExport> {
  const { id, caseId } = record;
  const clean = cleaner(protection);
  const picked = pickedFiles(record.filters);
  const files = await planFiles(caseId, picked, protection, clean);
  const content = { ...await findingsForExport(caseId, files, protection), checks: await checksForExport(caseId, files, protection) };
  const comparisons = { content, json: JSON.stringify(content, null, 2) };
  const auditLogs = await prisma.auditLog.findMany({
    where: { caseId, resourceType: { in: ['evidence', 'EvidenceFile'] }, resourceId: { in: files.map(({ file }) => file.id) } },
    orderBy: { createdAt: 'asc' },
  });

  const times = await timesForExport(caseId, files.map(({ file }) => file.id), clean);
  const manifest = buildExportManifest(caseId, {
    exportId: id,
    requestedBy: await officerOf(record.exportedById),
    approval: record.approvedById
      ? { approvedBy: await officerOf(record.approvedById), approvedAt: record.approvedAt!.toISOString(), reason: clean(record.reason ?? '') } : null,
    filters: { evidenceIds: picked },
  }, files, comparisons, auditLogs.map((log) => ({ ...log, purpose: log.purpose && clean(log.purpose) })), times);
  const manifestJson = JSON.stringify(manifest, null, 2);
  const manifestHash = sha256OfText(manifestJson);
  const signed = sign(manifestJson);
  // Anchored before the package is written, so that the package can say where the ledger holds it.
  const anchor = await anchorManifest(id, manifestHash);

  const storageKey = `exports/${caseId}/${id}.zip`;
  await store(storageKey, [
    ['manifest.json', manifestJson],
    ...(signed ? [['manifest.sig', signed.signature] as [string, string]] : []),
    ['anchor.json', JSON.stringify(anchor, null, 2)],
    ['report.pdf', await generatePdfReport({ manifest, anchor, results: content })],
    [COMPARISONS_ENTRY, comparisons.json],
    ...files.flatMap(({ path, result }): Array<[string, string]> => ('copy' in result ? [[path!, result.copy.text]] : [])),
  ]);

  // Not when it was refused or withdrawn while it was being built.
  const { count } = await prisma.caseExport.updateMany({
    where: { id, status: record.status },
    data: {
      status: 'COMPLETED', storageKey, manifestHash, ed25519Signature: signed?.signature ?? null, signingKeyFingerprint: signed?.fingerprint ?? null,
      ledgerAnchorId: anchor.ledgerEntryId, redactionVersion: REDACTION_VERSION, rulesHash: protection.rulesHash, completedAt: new Date(),
    },
  });
  if (count !== 1) throw AppError.conflict(409, 'This export was refused or withdrawn while it was being built.');
  return prisma.caseExport.findUniqueOrThrow({ where: { id } });
}

/** `userId` is the officer whose request leads to the building: the one who asked, or the one who approved. */
export async function buildPackage(record: CaseExport, userId: string): Promise<CaseExport> {
  const event = { action: 'EXPORT', actorType: 'USER', userId, caseId: record.caseId, resourceType: 'CaseExport', resourceId: record.id } as const;
  let clean = (_text: string) => 'The export could not be made.';
  try {
    const protection = await loadProtection(record.caseId);
    clean = cleaner(protection);
    const done = await build(record, protection);
    await audit.record({ ...event, outcome: 'SUCCESS', metadata: { step: 'build', approved: Boolean(record.approvedById) } });
    return done;
  } catch (error) {
    const message = clean(error instanceof Error ? error.message : 'Unknown error');
    await prisma.caseExport.updateMany({ where: { id: record.id, status: record.status }, data: { status: 'FAILED', errorMessage: message } });
    await audit.record({ ...event, outcome: 'ERROR', metadata: { step: 'build', error: message } });
    throw error instanceof AppError ? AppError.conflict(error.statusCode, message) : error;
  }
}
