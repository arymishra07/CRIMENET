/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { settleScan, scanStateOf } from '../../src/evidence/scan-state.js';
import type { Verdict } from '../../src/evidence/virus-scan.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';

const url = Bun.env.PGVECTOR_TEST_URL;
const CLEAN: Verdict = { state: 'CLEAN', engine: 'clamav' };
const FOUND: Verdict = { state: 'QUARANTINED', engine: 'clamav', details: 'stream: Sample FOUND' };
const FAILED: Verdict = { state: 'ERROR', engine: 'clamav', details: 'no answer' };

if (!url) {
  describe.skip('Two scans of one file (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const tag = `scan-race-${Date.now()}`;
  const files: string[] = [];
  let id = '';
  let caseId = '';

  const settle = (verdict: Verdict) => db.$transaction((tx) => settleScan(tx, id, verdict));
  const read = () => db.evidenceFile.findUniqueOrThrow({ where: { id } });
  const jobs = () => db.outboxEvent.count({ where: { payload: { path: ['evidenceFileId'], equals: id } } });

  beforeEach(async () => {
    if (!caseId) {
      const station = await db.policeStation.create({ data: { name: tag, code: tag, district: 'd', state: 's' } });
      const day = new Date('2026-01-01T00:00:00Z');
      const made = await db.case.create({
        data: { firNumber: tag, firYear: 2026, policeStationId: station.id, offenseType: 'THEFT', narrative: 'scenario', occurredAt: day, registeredAt: day },
      });
      caseId = made.id;
    }
    id = `${tag}-${files.length}`;
    files.push(id);
    await db.evidenceFile.create({
      data: {
        id, caseId, originalFileName: 'a.csv', declaredMimeType: 'text/csv', detectedMimeType: 'text/csv', sizeBytes: 1,
        sha256Hash: id, sha512Hash: id, storageKey: id, scanStatus: 'SCAN_UNAVAILABLE',
      },
    });
  });
  afterAll(async () => {
    for (const file of files) await db.outboxEvent.deleteMany({ where: { payload: { path: ['evidenceFileId'], equals: file } } });
    await db.evidenceFile.deleteMany({ where: { id: { in: files } } });
    if (caseId) await db.case.delete({ where: { id: caseId } });
    await db.policeStation.deleteMany({ where: { code: tag } });
    await db.$disconnect();
  });

  describe('Two scans of one file on Postgres', () => {
    it('queue one reading when both say clean', async () => {
      await Promise.all([settle(CLEAN), settle(CLEAN), settle(CLEAN), settle(CLEAN)]);
      expect((await read()).scanStatus).toBe('CLEAN');
      expect(await jobs()).toBe(1);
    });

    it('end quarantined when one of them flags it, whichever is first', async () => {
      await Promise.all([settle(CLEAN), settle(FOUND), settle(FAILED)]);
      expect(scanStateOf(await read())).toBe('QUARANTINED');
      await settle(CLEAN);
      expect(scanStateOf(await read())).toBe('QUARANTINED');
    });

    it('keep a clean file clean when a later scan fails', async () => {
      await settle(CLEAN);
      await settle(FAILED);
      expect((await read()).scanStatus).toBe('CLEAN');
    });

    it('cannot store a state nobody knows', async () => {
      const store = async () => await db.evidenceFile.update({ where: { id }, data: { scanStatus: 'PROBABLY_FINE' } });
      await expect(store()).rejects.toThrow('evidence_file_scan_status_known');
    });
  });
}
