/**
 * One file through its three places, on a real database: quarantine, original, working copy. What is changed, missing or
 * broken off at any point, and what the next job makes of it. Needs a Postgres with the migrations applied: set
 * PGVECTOR_TEST_URL. The file store is one in memory; with STORE_TEST=real it is the one of the S3 settings.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { inMemory, watched } from '../helpers/file-store.js';
import { realStore, type Bare } from '../helpers/real-store.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('The three places of a file (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  const settings: Record<string, unknown> = {};
  const realEnv = (await import('../../src/env.js')).env;
  mock.module('../../src/env.js', () => ({ env: new Proxy(realEnv, { get: (env, key) => (key in settings ? settings[key as string] : env[key as keyof typeof env]) }) }));

  let store: ReturnType<typeof watched>;
  let bare: Bare;
  if (Bun.env.STORE_TEST === 'real') {
    const real = await realStore();
    [store, bare] = [watched(real.modules), real.bare];
  } else {
    const { files, ...modules } = inMemory();
    store = watched(modules);
    bare = {
      put: async (key, bytes) => void files.set(key, { bytes, changedAt: new Date() }), get: async (key) => files.get(key)?.bytes ?? null,
      drop: async (key) => void files.delete(key), under: async (prefix) => [...files.keys()].filter((key) => key.startsWith(prefix)),
    };
  }
  mock.module('../../src/storage/object-store.js', () => store.objects);
  const parts = await import('../../src/storage/parts-store.js');
  mock.module('../../src/storage/parts-store.js', () => ({ ...parts, ...store.parts }));
  mock.module('../../src/direct-access/store-reader.js', () => store.reader);

  type Said = { state: string; engine: string | null; details?: string };
  const CLEAN: Said = { state: 'CLEAN', engine: 'stand-in' };
  let scanner: Said = CLEAN;
  const scan = await import('../../src/evidence/virus-scan.js');
  mock.module('../../src/evidence/virus-scan.js', () => ({ ...scan, startVirusScan: () => ({ write: async () => {}, end: () => {}, abort: () => {}, result: Promise.resolve(scanner) }) }));
  const record = async () => {};
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
  mock.module('../../src/insider/system-alert.js', () => ({ raiseSystemAlert: async () => {} }));
  mock.module('../../src/ledger/ledger-read.js', () => ({ ledgerRead: async () => null }));

  const { ingest } = await import('../../src/evidence/evidence-intake.service.js');
  const { attachToCase } = await import('../../src/evidence/fir-attach.js');
  const { discardIntake, endUnusedIntakes, giveFir } = await import('../../src/evidence/fir-intake.service.js');
  const { rescan } = await import('../../src/evidence/rescan.service.js');
  const { keepOriginal } = await import('../../src/evidence/copies/keep-original.js');
  const { compareWorkingCopy, originalOf, readWorkingCopy, withRecording } = await import('../../src/evidence/copies/working-copy.js');
  const { tidyCopies } = await import('../../src/evidence/copies/tidy-copies.js');
  const { howKept } = await import('../../src/evidence/copies/how-kept.js');
  const { checkStoredFile } = await import('../../src/direct-access/stored-check.js');
  const { noteLook } = await import('../../src/direct-access/incidents.js');

  const tag = `copies-${Date.now()}`;
  const [caseId, station, asha, admin] = [`${tag}-case`, `${tag}-station`, `${tag}-asha`, `${tag}-admin`];
  const DAY = 86_400_000;
  const sha = (bytes: Buffer, kind = 'sha256') => createHash(kind).update(bytes).digest('hex');
  const evil = Buffer.from('changed past the application');
  let salt = 0;

  /** A new file with bytes of its own, and where it may lie. */
  async function give(verdict: Said = CLEAN) {
    scanner = verdict;
    const bytes = Buffer.from(`${tag}, invented,${++salt}\n`);
    const { id } = await ingest({ user: undefined, caseId, stream: Readable.from([bytes]), fileName: 'list.csv', declaredMime: 'text/csv', origin: 'UPLOAD' });
    return { id, bytes, ...keysOf(id, `cases/${caseId}/evidence/${id}/original.csv`) };
  }
  const keysOf = (id: string, original: string) => ({ quarantine: `quarantine/${id}/original${original.slice(original.lastIndexOf('.'))}`, original, working: `working/${id}/copy${original.slice(original.lastIndexOf('.'))}` });
  type Given = Awaited<ReturnType<typeof give>>;
  /** Which of the three places hold something, and that it is what was received. */
  async function places({ bytes, quarantine, original, working }: Given) {
    const found = [];
    for (const [name, key] of [['quarantine', quarantine], ['original', original], ['working', working]] as const) {
      const present = await bare.get(key);
      if (present) found.push(present.equals(bytes) ? name : `other bytes in ${name}`);
    }
    return found;
  }
  const row = (id: string, place: 'QUARANTINE' | 'ORIGINAL' | 'WORKING') => db.storedCopy.findUnique({ where: { evidenceFileId_place: { evidenceFileId: id, place } } });
  const lockedAt = async (id: string) => (await db.evidenceFile.findUniqueOrThrow({ where: { id } })).changedOutsideAt;
  const incidents = (subject: string) => db.outsideChange.findMany({ where: { subject } });
  /** What a refused call says. (Bun's `expect().rejects` hangs on these.) */
  const refusal = async (work: Promise<unknown>) => work.then(() => 'done', (error: { statusCode?: number }) => error.statusCode ?? String(error));
  /** The minute after which a job that died no longer holds its place. */
  const claimRunsOut = (id: string) => db.storedCopy.updateMany({ where: { evidenceFileId: id, claimedUntil: { not: null } }, data: { claimedUntil: new Date(Date.now() - 1) } });
  const touched = (key: string) => store.log.filter((line) => line.endsWith(` ${key}`));

  beforeAll(async () => {
    const day = new Date('2026-01-01T00:00:00Z');
    await db.policeStation.create({ data: { id: station, name: tag, code: tag, district: 'd', state: 's' } });
    await db.user.createMany({ data: [[asha, 'SUPERVISOR'], [admin, 'ADMIN']].map(([id, role]) => ({ id: id!, name: id!, email: `${id}@example.test`, role: role as 'ADMIN', policeStationId: station })) });
    await db.case.create({ data: { id: caseId, firNumber: tag, firYear: 2026, policeStationId: station, offenseType: 'THEFT', narrative: 'scenario', occurredAt: day, registeredAt: day } });
  });
  beforeEach(() => {
    for (const key of Object.keys(settings)) delete settings[key];
    Object.assign(settings, { CLAMAV_HOST: 'scanner', ALLOW_UNSCANNED_FILES: false });
    store.log.length = 0;
  });
  // The rows stay: a stored version refuses removal, and the database is thrown away.
  afterAll(() => db.$disconnect());

  describe('a file that came in', () => {
    it('lies in quarantine and nowhere else, until a clean scan made it an original', async () => {
      const file = await give();
      expect(await places(file)).toEqual(['quarantine']);
      expect(await db.evidenceFile.findUnique({ where: { id: file.id } })).toMatchObject({ storageKey: file.original });
      store.log.length = 0;

      expect(await keepOriginal(file.id)).toBe('KEPT');
      expect(await places(file)).toEqual(['original']);
      // Looked first whether something lies there; read again after it was written; quarantine only goes at the end.
      expect(store.log).toEqual([`read ${file.original}`, `read ${file.quarantine}`, `write ${file.original}`, `read ${file.original}`, `remove ${file.quarantine}`]);
      const prints = { sizeBytes: BigInt(file.bytes.length), sha256: sha(file.bytes), sha512: sha(file.bytes, 'sha512') };
      expect(await row(file.id, 'QUARANTINE')).toMatchObject({ ...prints, state: 'REMOVED', madeFrom: null });
      expect(await row(file.id, 'ORIGINAL')).toMatchObject({ ...prints, state: 'KEPT', madeFrom: 'QUARANTINE', matches: true, claimedUntil: null });
      expect(await db.evidenceStageLog.count({ where: { evidenceFileId: file.id, stage: 'KEEP_ORIGINAL', status: 'COMPLETED' } })).toBe(1);
      const notes = await db.announcedWrite.findMany({ where: { storageKey: { in: [file.quarantine, file.original] } }, orderBy: { announcedAt: 'asc' } });
      expect(notes.map(({ kind, storageKey, failed, endedAt }) => [kind, storageKey, failed, endedAt !== null])).toEqual([
        ['WRITE', file.quarantine, false, true], ['WRITE', file.original, false, true], ['DELETE', file.quarantine, false, true],
      ]);

      store.log.length = 0;
      expect([await keepOriginal(file.id), store.log]).toEqual(['KEPT', []]);
    });

    it('is made once, however many jobs do it at the same time', async () => {
      const file = await give();
      expect(await Promise.all([1, 2, 3].map(() => keepOriginal(file.id, 20_000)))).toEqual(['KEPT', 'KEPT', 'KEPT']);
      expect(store.log.filter((line) => line === `write ${file.original}`)).toHaveLength(1);
      expect(await places(file)).toEqual(['original']);
    });

    it('that is on the case already leaves nothing behind', async () => {
      const file = await give();
      const again = await ingest({ user: undefined, caseId, stream: Readable.from([file.bytes]), fileName: 'again.csv', declaredMime: 'text/csv', origin: 'UPLOAD' });
      expect(again).toMatchObject({ id: file.id, duplicate: true });
      const written = store.log.filter((line) => line.startsWith('write quarantine/')).map((line) => line.slice(6));
      expect(written).toHaveLength(2);
      expect((await Promise.all(written.map((key) => bare.get(key)))).filter(Boolean)).toHaveLength(1);
    });

    it('with a virus never leaves quarantine, is kept, and is read by nobody', async () => {
      const file = await give({ state: 'QUARANTINED', engine: 'stand-in', details: 'Eicar-Test-Signature FOUND' });
      expect(await keepOriginal(file.id)).toBe('WAITS');
      settings.ALLOW_UNSCANNED_FILES = true;
      expect(await refusal(readWorkingCopy(file.id))).toBe(409);
      await tidyCopies(new Date(Date.now() + 100 * DAY));
      expect(await places(file)).toEqual(['quarantine']);
      expect(await row(file.id, 'ORIGINAL')).toBeNull();
    });
  });

  describe('what is changed on the way', () => {
    it('in quarantine, after the scan: no original is made, the bytes stay, the file is shut', async () => {
      const file = await give();
      await bare.put(file.quarantine, evil);
      expect(await keepOriginal(file.id)).toBe('DIFFERS');
      expect(await places(file)).toEqual(['other bytes in quarantine']);
      expect(await lockedAt(file.id)).not.toBeNull();
      expect(await incidents(`file:${file.id}`)).toMatchObject([{ state: 'OPEN', found: { check: 'MISMATCH', changed: 'FILE', presentSha256: sha(evil) } }]);
      expect(await db.evidenceStageLog.count({ where: { evidenceFileId: file.id, stage: 'KEEP_ORIGINAL', status: 'ERROR' } })).toBe(1);
      expect(await keepOriginal(file.id)).toBe('WAITS');
      await tidyCopies();
      expect(await places(file)).toEqual(['other bytes in quarantine']);

      // The good file is put back, and two people have looked at what happened.
      await bare.put(file.quarantine, file.bytes);
      const { id } = (await incidents(`file:${file.id}`))[0]!;
      await noteLook(id, { id: admin, role: 'ADMIN', policeStationId: null }, 'Asked who changed it.');
      await noteLook(id, { id: asha, role: 'SUPERVISOR', policeStationId: station }, 'The copy of the sender is the same.');
      await checkStoredFile(file.id);
      expect([await lockedAt(file.id), await keepOriginal(file.id), await places(file)]).toEqual([null, 'KEPT', ['original']]);
    });

    it('something else in the place of the original: it is not used and not written over, and quarantine stays', async () => {
      const file = await give();
      await bare.put(file.original, evil);
      expect(await keepOriginal(file.id)).toBe('DIFFERS');
      expect(await places(file)).toEqual(['quarantine', 'other bytes in original']);
      expect(touched(file.original).every((line) => line.startsWith('read '))).toBe(true);
      expect([await row(file.id, 'ORIGINAL'), await lockedAt(file.id)]).toMatchObject([{ state: 'DIFFERS', matches: false }, expect.any(Date)]);
    });

    it('missing from quarantine: an error, and nothing is taken for the original', async () => {
      const file = await give();
      await bare.drop(file.quarantine);
      expect([await keepOriginal(file.id), await places(file)]).toEqual(['DIFFERS', []]);
      expect(await incidents(`file:${file.id}`)).toMatchObject([{ found: { check: 'MISSING' } }]);
    });

    it('in the original itself: found by the check, and shut for every reader', async () => {
      const file = await give();
      await keepOriginal(file.id);
      await bare.put(file.original, evil);
      // Nobody has noticed yet. The first reader does, because it has no working copy.
      expect(await refusal(readWorkingCopy(file.id))).toBe(422);
      expect(await lockedAt(file.id)).not.toBeNull();
      expect(await places(file)).toEqual(['other bytes in original']);
      expect(await row(file.id, 'ORIGINAL')).toMatchObject({ state: 'KEPT', matches: false });
    });

    it('in the working copy: thrown away, reported, and made again from the original', async () => {
      const file = await give();
      expect((await readWorkingCopy(file.id)).equals(file.bytes)).toBe(true);
      expect(await places(file)).toEqual(['original', 'working']);
      await bare.put(file.working, evil);
      expect((await readWorkingCopy(file.id)).equals(file.bytes)).toBe(true);
      expect(await places(file)).toEqual(['original', 'working']);
      expect(await incidents(`object:${file.working}`)).toMatchObject([{ state: 'OPEN', caseId, found: { check: 'MISMATCH', presentSha256: sha(evil) } }]);
      expect(await lockedAt(file.id)).toBeNull();

      await bare.put(file.working, evil);
      expect([await compareWorkingCopy(file.id), await compareWorkingCopy(file.id), await places(file)]).toEqual(['REPLACED', 'MATCH', ['original', 'working']]);
    });

    it('in the working copy and the original: nobody reads anything', async () => {
      const file = await give();
      await readWorkingCopy(file.id);
      await bare.put(file.working, evil);
      await bare.put(file.original, evil);
      expect(await refusal(readWorkingCopy(file.id))).toBe(422);
      expect(await lockedAt(file.id)).not.toBeNull();
      expect((await bare.get(file.original))!.equals(evil)).toBe(true);
    });
  });

  describe('a server that dies', () => {
    it.each([
      ['before write', 'cases/'], ['after write', 'cases/'], ['before remove', 'quarantine/'], ['after remove', 'quarantine/'],
    ] as const)('%s %s: the next job ends with one original and loses nothing', async (step, under) => {
      const file = await give();
      await store.dieAt(step, under, () => keepOriginal(file.id));
      expect((await places(file)).length).toBeGreaterThanOrEqual(1);
      if (under === 'cases/') {
        // Until its minute is over the place belongs to the job that died.
        expect(await keepOriginal(file.id)).toBe('BUSY');
        await claimRunsOut(file.id);
      }
      store.log.length = 0;
      expect(await keepOriginal(file.id)).toBe('KEPT');
      expect(await places(file)).toEqual(['original']);
      expect(store.log.filter((line) => line.startsWith('write'))).toHaveLength(step === 'before write' ? 1 : 0);
      expect([(await row(file.id, 'QUARANTINE'))?.state, (await row(file.id, 'ORIGINAL'))?.state]).toEqual(['REMOVED', 'KEPT']);
    });

    it.each(['before write', 'after write'] as const)('%s of a working copy: the next reader makes it', async (step) => {
      const file = await give();
      await keepOriginal(file.id);
      await store.dieAt(step, 'working/', () => readWorkingCopy(file.id));
      expect(await row(file.id, 'WORKING')).toBeNull();
      expect((await readWorkingCopy(file.id)).equals(file.bytes)).toBe(true);
      expect(await places(file)).toEqual(['original', 'working']);
    });

    it('after the bytes came in and before they were on record: they are removed a day later', async () => {
      scanner = CLEAN;
      const send = () => ingest({ user: undefined, caseId, stream: Readable.from([Buffer.from(`${tag} lost ${++salt}`)]), fileName: 'lost.csv', declaredMime: 'text/csv', origin: 'UPLOAD' });
      await store.dieAt('after write', 'quarantine/', send);
      const key = store.log.at(-1)!.slice('write '.length);
      await tidyCopies();
      expect(await bare.get(key)).not.toBeNull();
      await tidyCopies(new Date(Date.now() + 1.5 * DAY));
      expect(await bare.get(key)).toBeNull();
    });

    it('with a file store that is restored newer than the database: the original is found and taken', async () => {
      const file = await give();
      await bare.put(file.original, file.bytes);
      await bare.drop(file.quarantine);
      expect((await checkStoredFile(file.id))?.found.check).toBe('MATCH');
      expect([await keepOriginal(file.id), await places(file)]).toEqual(['KEPT', ['original']]);
    });
  });

  describe('a file that no scanner has cleared', () => {
    it.each([
      ['no scanner', { state: 'SCAN_UNAVAILABLE', engine: null }], ['too large for it', { state: 'TOO_LARGE_FOR_SCANNER', engine: null, details: 'Too large' }],
    ])('stays in quarantine and shut (%s), and moves on the same way after a clean scan', async (_, verdict) => {
      const file = await give(verdict);
      expect([await keepOriginal(file.id), await refusal(readWorkingCopy(file.id)), await places(file)]).toEqual(['WAITS', 409, ['quarantine']]);
      expect((await checkStoredFile(file.id))?.found.check).toBe('MATCH');
      expect(await howKept((await db.evidenceFile.findUniqueOrThrow({ where: { id: file.id } })))).toMatchObject({ original: { state: 'WAITS', keptAt: null, matches: true }, working: { state: 'NOT_MADE' } });

      scanner = CLEAN;
      expect(await rescan(file.id, asha)).toBe('CLEAN');
      expect((await tidyCopies()).movedOn).toBeGreaterThanOrEqual(1);
      expect(await places(file)).toEqual(['original']);
    });

    it('is read from a working copy too where the setting allows that, and then has no original yet', async () => {
      settings.ALLOW_UNSCANNED_FILES = true;
      const file = await give({ state: 'SCAN_UNAVAILABLE', engine: null });
      expect((await readWorkingCopy(file.id)).equals(file.bytes)).toBe(true);
      expect(await places(file)).toEqual(['quarantine', 'working']);
      expect(await row(file.id, 'WORKING')).toMatchObject({ madeFrom: 'QUARANTINE' });
      expect(await originalOf({ id: file.id, storageKey: file.original })).toEqual({ storageKey: file.quarantine, from: 'QUARANTINE' });
    });

    it('is handed to the closed reader of recordings where it lies, with the fingerprint it has to have', async () => {
      const file = await give({ state: 'TOO_LARGE_FOR_SCANNER', engine: null });
      await db.evidenceFile.update({ where: { id: file.id }, data: { detectedMimeType: 'video/mp4' } });
      expect(await withRecording(file.id, async (copy) => copy)).toEqual({ storageKey: file.quarantine, sha256: sha(file.bytes) });
      expect(await places(file)).toEqual(['quarantine']);
    });
  });

  describe('working copies', () => {
    it('are made once, from the original, and compared each time', async () => {
      const file = await give();
      await readWorkingCopy(file.id);
      const made = (await row(file.id, 'WORKING'))!;
      expect(made).toMatchObject({ madeFrom: 'ORIGINAL', state: 'KEPT', matches: true, sha256: sha(file.bytes) });
      store.log.length = 0;
      await readWorkingCopy(file.id);
      expect(store.log).toEqual([`read ${file.working}`]);
      expect((await row(file.id, 'WORKING'))!.comparedAt!.getTime()).toBeGreaterThanOrEqual(made.comparedAt!.getTime());
    });

    it('of a recording above the usual limit are not stored: the original is named to the closed reader', async () => {
      const file = await give();
      settings.EVIDENCE_MAX_MB = 0;
      expect(await withRecording(file.id, async (copy) => copy)).toEqual({ storageKey: file.original, sha256: sha(file.bytes) });
      expect([await refusal(readWorkingCopy(file.id)), await places(file)]).toEqual([413, ['original']]);
      expect(await howKept(await db.evidenceFile.findUniqueOrThrow({ where: { id: file.id } }))).toMatchObject({ original: { state: 'KEPT' }, working: { state: 'TOO_LARGE' } });
    });

    it('go when nobody used them for the time that is set, and come back when somebody reads', async () => {
      const file = await give();
      await readWorkingCopy(file.id);
      await tidyCopies(new Date(Date.now() + 29 * DAY));
      expect(await places(file)).toEqual(['original', 'working']);
      await tidyCopies(new Date(Date.now() + 31 * DAY));
      expect([await places(file), (await row(file.id, 'WORKING'))?.state]).toEqual([['original'], 'REMOVED']);
      await readWorkingCopy(file.id);
      expect(await places(file)).toEqual(['original', 'working']);
    });

    it('that are gone from the store are made again, and that alone is no incident', async () => {
      const file = await give();
      await readWorkingCopy(file.id);
      await bare.drop(file.working);
      expect((await readWorkingCopy(file.id)).equals(file.bytes)).toBe(true);
      expect(await incidents(`object:${file.working}`)).toEqual([]);
    });
  });

  describe('a file that was stored before this', () => {
    it('is not moved; it gets a working copy when it is read, and a time once it was compared', async () => {
      const bytes = Buffer.from(`${tag} old`);
      const id = `${tag}-old`;
      const old = { id, bytes, ...keysOf(id, `cases/${caseId}/evidence/${id}/original.txt`) };
      const file = await db.evidenceFile.create({ data: {
        id, caseId, originalFileName: 'old.txt', declaredMimeType: 'text/plain', detectedMimeType: 'text/plain', sizeBytes: BigInt(bytes.length), sha256Hash: sha(bytes), sha512Hash: sha(bytes, 'sha512'),
        storageKey: old.original, scanStatus: 'CLEAN', version: { create: { documentId: id, version: 1 } },
      } });
      await bare.put(old.original, bytes);
      expect(await howKept(file)).toMatchObject({ original: { state: 'STORED_BEFORE', comparedAt: null, matches: null }, working: { state: 'NOT_MADE' } });
      expect([await keepOriginal(id), store.log]).toEqual(['KEPT', []]);
      expect((await readWorkingCopy(id)).equals(bytes)).toBe(true);
      expect(await places(old)).toEqual(['original', 'working']);
      await checkStoredFile(id);
      expect(await howKept(file)).toMatchObject({ original: { state: 'STORED_BEFORE', keptAt: null, comparedAt: expect.any(String), matches: true }, working: { state: 'MADE', fromOriginal: true, matches: true } });
    });
  });

  describe('an FIR before its case', () => {
    const giveOne = async () => {
      scanner = CLEAN;
      const bytes = Buffer.from(`%PDF-1.4 ${tag} ${++salt}`);
      const { id } = await giveFir(asha, { stream: Readable.from([bytes]), fileName: 'fir.pdf', declaredMime: 'application/pdf' });
      return { id, bytes, ...keysOf(id, `intake/${id}/original.pdf`) };
    };

    it('goes the same way, and keeps its original when it becomes the FIR of a case', async () => {
      const fir = await giveOne();
      expect(await places(fir)).toEqual(['quarantine']);
      expect((await readWorkingCopy(fir.id)).equals(fir.bytes)).toBe(true);
      expect(await places(fir)).toEqual(['original', 'working']);
      await db.$transaction((tx) => attachToCase(tx, asha, fir.id, caseId));
      expect(await db.evidenceFile.findUnique({ where: { id: fir.id } })).toMatchObject({ storageKey: fir.original });
      store.log.length = 0;
      expect([(await readWorkingCopy(fir.id)).equals(fir.bytes), store.log, await keepOriginal(fir.id)]).toEqual([true, [`read ${fir.working}`], 'KEPT']);
    });

    it('that becomes evidence while it is still in quarantine moves on from there', async () => {
      const fir = await giveOne();
      await db.$transaction((tx) => attachToCase(tx, asha, fir.id, caseId));
      expect((await checkStoredFile(fir.id))?.found.check).toBe('MATCH');
      expect([await keepOriginal(fir.id), await places(fir)]).toEqual(['KEPT', ['original']]);
    });

    it('that was changed in quarantine is not read, and that is reported', async () => {
      const fir = await giveOne();
      await bare.put(fir.quarantine, evil);
      expect([await refusal(readWorkingCopy(fir.id)), await places(fir)]).toEqual([422, ['other bytes in quarantine']]);
      expect(await incidents(`object:${fir.quarantine}`)).toMatchObject([{ found: { presentSha256: sha(evil) } }]);
    });

    it('that is taken back leaves nothing in any place', async () => {
      const fir = await giveOne();
      await readWorkingCopy(fir.id);
      await discardIntake(asha, fir.id);
      expect([await places(fir), await keepOriginal(fir.id)]).toEqual([[], 'WAITS']);
      expect(await db.firIntake.findUnique({ where: { id: fir.id } })).toMatchObject({ state: 'DISCARDED', bytesRemovedAt: expect.any(Date) });
    });

    it('that is taken back while its original is being made leaves nothing either', async () => {
      const fir = await giveOne();
      await store.dieAt('after write', 'intake/', () => keepOriginal(fir.id));
      await discardIntake(asha, fir.id);
      // The other job may still be writing, so nothing is removed yet.
      expect((await db.firIntake.findUniqueOrThrow({ where: { id: fir.id } })).bytesRemovedAt).toBeNull();
      await claimRunsOut(fir.id);
      await endUnusedIntakes();
      expect([await places(fir), await keepOriginal(fir.id)]).toEqual([[], 'WAITS']);
    });
  });
}
