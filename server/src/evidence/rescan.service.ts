/** Scans stored files that were uploaded while no scanner could answer. */
import { createHash } from 'node:crypto';
import { audit } from '../audit/audit.service.js';
import { env } from '../env.js';
import prisma from '../lib/db.js';
import { downloadStream } from '../storage/object-store.js';
import { AppError } from '../types/app-error.js';
import { goneIsNull, whereItLies } from './copies/places.js';
import { scanStateOf, settleScan, WAITING_FOR_SCAN, type ScanState } from './scan-state.js';
import { scannerMaxBytes, TOO_LARGE, tooLargeForScanner } from './scan-size.js';
import { startVirusScan, type Verdict } from './virus-scan.js';

async function scanStored(file: { id: string; storageKey: string; sha256Hash: string }, host: string): Promise<Verdict> {
  const scan = startVirusScan(host);
  const hash = createHash('sha256');
  try {
    const { answer } = await whereItLies(file, (key) => downloadStream(key).catch(goneIsNull), (stream) => stream === null);
    if (!answer) throw new Error('The stored file is missing');
    for await (const chunk of answer) {
      const bytes = Buffer.from(chunk as Buffer);
      hash.update(bytes);
      await scan.write(bytes);
    }
  } catch {
    scan.abort();
    return { state: 'ERROR', engine: null, details: 'The stored file could not be read' };
  }
  scan.end();
  const verdict = await scan.result;
  // "Clean" said about other bytes is worth nothing.
  if (verdict.state === 'CLEAN' && hash.digest('hex') !== file.sha256Hash.toLowerCase()) {
    return { state: 'ERROR', engine: null, details: 'The stored file no longer matches its fingerprint' };
  }
  return verdict;
}

/** `userId` is the officer who asked, or null when it is the server's own round. */
export async function rescan(evidenceFileId: string, userId: string | null): Promise<ScanState> {
  const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId } });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  const before = scanStateOf(file);
  if (before === 'CLEAN' || before === 'QUARANTINED') return before;
  const tooLarge = tooLargeForScanner(file.sizeBytes);
  if (before === 'TOO_LARGE_FOR_SCANNER' && tooLarge) return before;
  if (!env.CLAMAV_HOST) throw AppError.notConfigured('The virus scanner', ['CLAMAV_HOST']);

  const startedAt = new Date();
  const verdict = tooLarge ? TOO_LARGE : await scanStored(file, env.CLAMAV_HOST);
  await prisma.$transaction(async (tx) => {
    await settleScan(tx, evidenceFileId, verdict);
    await tx.evidenceStageLog.create({
      data: {
        evidenceFileId,
        stage: 'VIRUS_SCAN',
        status: verdict.state === 'CLEAN' || verdict.state === 'QUARANTINED' ? 'COMPLETED' : 'ERROR',
        startedAt,
        finishedAt: new Date(),
        error: verdict.details ?? null,
      },
    });
  });
  await audit.record({
    action: userId ? 'WRITE' : 'SYSTEM_TASK',
    actorType: userId ? 'USER' : 'SYSTEM',
    outcome: verdict.state === 'CLEAN' || verdict.state === 'QUARANTINED' ? 'SUCCESS' : 'ERROR',
    ...(userId ? { userId } : {}),
    caseId: file.caseId,
    resourceType: 'evidence',
    resourceId: evidenceFileId,
    metadata: { step: 'virus-scan', before, after: verdict.state },
  });
  return scanStateOf(await prisma.evidenceFile.findUniqueOrThrow({ where: { id: evidenceFileId } }));
}

/** Files waiting for a scan, a few at random, so that one that always fails does not hold up the rest. */
export async function filesToRescan(limit = 20): Promise<string[]> {
  if (!env.CLAMAV_HOST) return [];
  const waiting = await prisma.evidenceFile.findMany({
    where: {
      OR: [
        { scanStatus: null },
        { scanStatus: { in: WAITING_FOR_SCAN } },
        // The scanner's limit may have been raised.
        { scanStatus: 'TOO_LARGE_FOR_SCANNER', sizeBytes: { lte: scannerMaxBytes() } },
      ],
      processingStatus: { not: 'QUARANTINED' },
      // Decoys have no stored bytes.
      isTripwire: false,
    },
    select: { id: true },
    take: 1000,
  });
  return waiting
    .map((file) => ({ id: file.id, turn: Math.random() }))
    .sort((a, b) => a.turn - b.turn)
    .slice(0, limit)
    .map((file) => file.id);
}
