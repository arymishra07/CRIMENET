/**
 * Large recordings in parts, over HTTP on a real database. The file store is a stand-in in memory. Needs a Postgres with
 * the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { fakeSession, serve } from '../helpers/http.js';
import { noStore } from '../helpers/working-copies.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Recordings in parts (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const settings: Record<string, unknown> = {};
  const realEnv = (await import('../../src/env.js')).env;
  mock.module('../../src/env.js', () => ({ env: new Proxy(realEnv, { get: (env, key) => (key in settings ? settings[key as string] : env[key as keyof typeof env]) }) }));

  /** Takes whatever it is given, as a store that does not check would. */
  const unfinished = new Map<string, Map<number, Buffer>>();
  const objects = new Map<string, Buffer>();
  let storeAway = false;
  let written = 0;
  let begun = 0;
  mock.module('../../src/storage/parts-store.js', () => ({
    beginObject: async () => {
      unfinished.set(`up-${++begun}`, new Map());
      return `up-${begun}`;
    },
    storePart: async ({ storeUploadId }: { storeUploadId: string }, number: number, body: Readable) => {
      if (storeAway) throw new Error('away');
      const chunks: Buffer[] = [];
      for await (const chunk of body) chunks.push(chunk as Buffer);
      written++;
      unfinished.get(storeUploadId)!.set(number, Buffer.concat(chunks));
    },
    storedSize: async (key: string) => objects.get(key)?.length ?? null,
    joinParts: async ({ storageKey, storeUploadId }: { storageKey: string; storeUploadId: string }) => {
      if (!unfinished.has(storeUploadId)) throw Object.assign(new Error('gone'), { name: 'NoSuchUpload' });
      const parts = [...unfinished.get(storeUploadId)!].sort(([a], [b]) => a - b);
      objects.set(storageKey, Buffer.concat(parts.map(([, bytes]) => bytes)));
      unfinished.delete(storeUploadId);
    },
    dropParts: async ({ storeUploadId }: { storeUploadId: string }) => {
      if (storeAway) throw new Error('away');
      unfinished.delete(storeUploadId);
    },
    dropObject: async (key: string) => void objects.delete(key),
  }));
  mock.module('../../src/storage/object-store.js', () => ({
    ...noStore,
    downloadStream: async (key: string) => Readable.from(objects.get(key)!.toString('latin1').match(/[\s\S]{1,700}/g)!.map((piece) => Buffer.from(piece, 'latin1'))),
    downloadAsBuffer: async (key: string) => objects.get(key)!,
    uploadStream: async (key: string) => key,
  }));
  const audits: Array<Record<string, any>> = [];
  const record = async (event: Record<string, unknown>) => void audits.push(event);
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
  let who = '';
  let role = 'INSPECTOR';
  const tag = `parts-${Date.now()}`;
  const station = `${tag}-station`;
  mock.module('../../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => fakeSession({ id: who, role, policeStationId: station }) } } }));

  const { recordingUploadRouter } = await import('../../src/routes/recording-upload.routes.js');
  const { checkRecording } = await import('../../src/evidence/recording-upload/check-recording.js');
  const { cleanUp, endOldUploads } = await import('../../src/evidence/recording-upload/clean-up.js');
  const { userLimiter } = await import('../../src/middleware/perimeter.middleware.js');
  let server = serve([['/api/evidence', recordingUploadRouter]]);

  const asha = `${tag}-asha`;
  const binod = `${tag}-binod`;
  const caseId = `${tag}-case`;
  const PART = 1024;
  let salt = 0;
  /** Each its own bytes. An MP4 by its first ones, and nothing more. */
  const video = (size: number) => {
    const bytes = Buffer.alloc(size, `${++salt}-invented `);
    Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(4), Buffer.from('isommp42')]).copy(bytes);
    return bytes;
  };
  const sha = (bytes: Buffer, kind = 'sha256') => createHash(kind).update(bytes).digest('hex');
  const piece = (bytes: Buffer, number: number) => bytes.subarray((number - 1) * PART, number * PART);

  async function call(method: string, path: string, body?: object | Buffer, headers: Record<string, string> = {}) {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(`${server.url}/api/evidence${path}`, {
      method,
      headers: { 'content-type': raw ? 'application/octet-stream' : 'application/json', ...headers },
      ...(method === 'GET' ? {} : { body: raw ? new Uint8Array(body) : JSON.stringify(body ?? {}) }),
    });
    const answer = (await res.json()) as { message: string; data: Record<string, any> };
    return { status: res.status, message: answer.message, data: answer.data };
  }
  const start = (bytes: Buffer, more: object = {}) => call('POST', `/cases/${caseId}/uploads`, { fileName: 'cctv.mp4', mimeType: 'video/mp4', sizeBytes: bytes.length, ...more });
  const send = (id: string, bytes: Buffer, number: number, sha256 = sha(piece(bytes, number))) =>
    call('PUT', `/uploads/${id}/parts/${number}`, piece(bytes, number), { 'x-part-sha256': sha256 });
  const row = (id: string) => db.recordingUpload.findUniqueOrThrow({ where: { id } });
  const evidence = (id: string) => db.evidenceFile.findUnique({ where: { id }, include: { stageLogs: true, version: true } });
  const jobs = (topic: string, key: string, id: string) => db.outboxEvent.count({ where: { topic, payload: { path: [key], equals: id } } });
  async function sendAll(bytes: Buffer, more: object = {}) {
    const { data } = await start(bytes, more);
    for (let number = 1; number <= data.partCount; number++) expect((await send(data.id, bytes, number)).status).toBe(200);
    return data.id as string;
  }

  beforeAll(async () => {
    const day = new Date('2026-01-01T00:00:00Z');
    await db.policeStation.create({ data: { id: station, name: tag, code: tag, district: 'd', state: 's' } });
    for (const id of [asha, binod]) await db.user.create({ data: { id, name: id, email: `${id}@example.test`, role: 'INSPECTOR' } });
    await db.case.create({ data: { id: caseId, firNumber: tag, firYear: 2026, policeStationId: station, offenseType: 'THEFT', narrative: 'scenario', occurredAt: day, registeredAt: day } });
  });
  beforeEach(async () => {
    for (const key of Object.keys(settings)) delete settings[key];
    Object.assign(settings, { RECORDING_PART_MB: PART / 1024 / 1024, RECORDING_MAX_MB: 1, CLAMAV_HOST: '', ALLOW_UNSCANNED_FILES: false });
    who = asha;
    role = 'INSPECTOR';
    storeAway = false;
    written = 0;
    audits.length = 0;
    unfinished.clear();
    await userLimiter.delete(asha);
    await db.recordingUploadPart.deleteMany({ where: { upload: { caseId } } });
    await db.recordingUpload.deleteMany({ where: { caseId } });
    await db.caseAssignment.deleteMany({ where: { caseId } });
    for (const userId of [asha, binod]) await db.caseAssignment.create({ data: { caseId, userId, role: 'OWNER', grantedById: asha } });
  });
  afterAll(async () => {
    server.close();
    await db.outboxEvent.deleteMany({ where: { payload: { path: ['caseId'], equals: caseId } } });
    await db.recordingUploadPart.deleteMany({ where: { upload: { caseId } } });
    await db.recordingUpload.deleteMany({ where: { caseId } });
    await db.caseAssignment.deleteMany({ where: { caseId } });
    // Its evidence rows stay: a version cannot be deleted, and the database is thrown away.
    await db.$disconnect();
  });

  describe('A recording in parts', () => {
    it('becomes evidence only after the check, with the fingerprints of the same bytes', async () => {
      const bytes = video(PART * 3 + 100);
      const started = await start(bytes, { sha256: sha(bytes), sourceType: 'SURVEILLANCE' });
      expect(started).toMatchObject({ status: 201, data: { partCount: 4, partBytes: PART, state: 'RECEIVING', arrivedParts: 0, evidence: null } });
      const id = started.data.id;
      for (const number of [3, 1, 4, 2]) expect((await send(id, bytes, number)).status).toBe(200);
      expect(await call('POST', `/uploads/${id}/finish`)).toMatchObject({ status: 202, data: { state: 'CHECKING', evidence: null } });
      expect((await call('POST', `/uploads/${id}/finish`)).status).toBe(202);
      expect(await jobs('recording.sent', 'uploadId', id)).toBe(1);
      expect(await evidence(id)).toBeNull();

      expect(await checkRecording(id)).toEqual({ state: 'RECORDED' });
      const upload = await row(id);
      const file = (await evidence(id))!;
      expect(file).toMatchObject({
        sha256Hash: sha(bytes), sha512Hash: sha(bytes, 'sha512'), sizeBytes: BigInt(bytes.length), detectedMimeType: 'video/mp4', originalFileName: 'cctv.mp4',
        uploadedById: asha, ledgerState: 'PENDING', scanStatus: 'SCAN_UNAVAILABLE', sourceType: 'SURVEILLANCE', version: { version: 1, sha256: sha(bytes) },
      });
      expect(file.stageLogs.find((log) => log.stage === 'UPLOAD_IN_PARTS')).toMatchObject({ startedAt: upload.startedAt, finishedAt: upload.sentAt });
      // It waits in quarantine. Nothing lies in the place of the original before a scan has cleared it.
      expect([file.storageKey, upload.storageKey]).toEqual([`cases/${caseId}/evidence/${id}/original`, `quarantine/${id}/original`]);
      expect([objects.has(file.storageKey), objects.get(upload.storageKey)!.equals(bytes)]).toEqual([false, true]);
      expect(await db.storedCopy.findMany({ where: { evidenceFileId: id } })).toMatchObject([
        { place: 'QUARANTINE', state: 'KEPT', storageKey: upload.storageKey, sizeBytes: BigInt(bytes.length), sha256: sha(bytes), sha512: sha(bytes, 'sha512') },
      ]);
      expect(audits.map((entry) => entry.metadata.step).filter(Boolean)).toEqual(['upload-start', 'upload-finish', 'upload-recorded']);

      // The job service may deliver twice, and the clean-up must not touch what is evidence now.
      expect(await checkRecording(id)).toEqual({ state: 'RECORDED' });
      await db.recordingUpload.update({ where: { id }, data: { cleanedAt: null } });
      await cleanUp(id);
      expect(objects.has(upload.storageKey)).toBe(true);
    });

    it('keeps what the officer said about its collection, with the file and not beside it', async () => {
      const collection = { collectedAt: '2026-12-20T14:30:00+05:30', collectedBy: 'SI Test', source: 'recorder of an invented shop' };
      const bytes = video(PART + 7);
      expect((await start(bytes, { collection: { collectedBy: '  ' } })).status).toBe(400);
      const { data: { id } } = await start(bytes, { collection });
      for (const number of [1, 2]) await send(id, bytes, number);
      await call('POST', `/uploads/${id}/finish`);
      expect(await db.collectionStatement.count({ where: { caseId } })).toBe(0);
      await checkRecording(id);
      const said = { statedById: asha, collectedAt: new Date(collection.collectedAt), enteredAs: collection.collectedAt, collectedBy: 'SI Test', source: collection.source };
      expect(await db.collectionStatement.findMany({ where: { evidenceFileId: id } })).toMatchObject([said]);
      expect((await row(id)).collection).toBeNull();

      // The same bytes again: the second statement belongs to the file that is here already.
      const second = (await start(bytes, { collection: { source: 'copy on a stick' } })).data.id;
      for (const number of [1, 2]) await send(second, bytes, number);
      await call('POST', `/uploads/${second}/finish`);
      await checkRecording(second);
      expect(await db.collectionStatement.count({ where: { evidenceFileId: id } })).toBe(2);
    });

    it('is not finished while a part is missing, and makes one record when two jobs run together', async () => {
      const bytes = video(PART * 2);
      const { data } = await start(bytes);
      await send(data.id, bytes, 2);
      expect(await call('POST', `/uploads/${data.id}/finish`)).toMatchObject({ status: 409, message: '1 of 2 parts are missing.' });
      await send(data.id, bytes, 1);
      await call('POST', `/uploads/${data.id}/finish`);
      await Promise.all([checkRecording(data.id), checkRecording(data.id)]);
      expect(await db.evidenceFile.count({ where: { caseId, sha256Hash: sha(bytes) } })).toBe(1);
      expect(audits.filter((entry) => entry.metadata.step === 'upload-recorded')).toHaveLength(1);
    });

    it('takes a repeated part once, and refuses one with other content', async () => {
      const bytes = video(PART * 2);
      const { data } = await start(bytes);
      expect((await send(data.id, bytes, 2)).data).toEqual({ number: 2, again: false });
      expect((await send(data.id, bytes, 2)).data).toEqual({ number: 2, again: true });
      expect(written).toBe(1);
      const other = video(PART * 2);
      expect(await send(data.id, other, 2)).toMatchObject({ status: 409, message: expect.stringContaining('not the file') });
      expect(written).toBe(1);
    });

    it('does not count a part that is damaged, of the wrong length, out of range or not taken by the store', async () => {
      const bytes = video(PART * 2);
      const { data } = await start(bytes);
      expect(await send(data.id, bytes, 1, sha(Buffer.from('other')))).toMatchObject({ status: 400, message: expect.stringContaining('does not match its SHA-256') });
      expect((await call('PUT', `/uploads/${data.id}/parts/1`, bytes.subarray(0, 10), { 'x-part-sha256': sha(bytes.subarray(0, 10)) })).status).toBe(400);
      expect((await send(data.id, bytes, 3)).status).toBe(400);
      expect((await call('PUT', `/uploads/${data.id}/parts/1`, piece(bytes, 1))).status).toBe(400);
      storeAway = true;
      expect((await send(data.id, bytes, 1)).status).toBe(503);
      storeAway = false;
      expect((await call('GET', `/uploads/${data.id}`)).data).toMatchObject({ arrivedParts: 0, arrived: [] });
      expect((await send(data.id, bytes, 1)).status).toBe(200);
    });

    it('goes on after a restart of the server, for the officer who started it and nobody else', async () => {
      const bytes = video(PART * 3);
      const { data } = await start(bytes);
      await send(data.id, bytes, 2);
      server.close();
      server = serve([['/api/evidence', recordingUploadRouter]]);

      const list = await call('GET', `/cases/${caseId}/uploads`);
      expect(list.data.uploads).toMatchObject([{ id: data.id, state: 'RECEIVING', arrivedParts: 1 }]);
      expect((await call('GET', `/uploads/${data.id}`)).data.arrived).toEqual([{ number: 2, sha256: sha(piece(bytes, 2)) }]);

      who = binod; // on the same case, with the same rights
      expect((await call('GET', `/cases/${caseId}/uploads`)).data.uploads).toEqual([]);
      for (const refused of [await call('GET', `/uploads/${data.id}`), await send(data.id, bytes, 1), await call('POST', `/uploads/${data.id}/finish`), await call('POST', `/uploads/${data.id}/cancel`)]) {
        expect(refused).toMatchObject({ status: 403, message: expect.stringContaining('Another officer') });
      }
      who = asha;
      await send(data.id, bytes, 1);
      await send(data.id, bytes, 3);
      expect((await call('POST', `/uploads/${data.id}/finish`)).status).toBe(202);
    });

    it('stops when the officer loses the case in between, for every request', async () => {
      const bytes = video(PART * 2);
      const { data } = await start(bytes);
      await send(data.id, bytes, 1);
      await db.caseAssignment.deleteMany({ where: { caseId, userId: asha } });
      expect((await send(data.id, bytes, 2)).status).toBe(403);
      for (const [method, path] of [['GET', ''], ['POST', '/finish'], ['POST', '/cancel']] as const) expect((await call(method, `/uploads/${data.id}${path}`)).status).toBe(403);
      expect((await start(bytes)).status).toBe(403);
      expect((await call('GET', `/cases/${caseId}/uploads`)).status).toBe(403);
      expect(await row(data.id)).toMatchObject({ state: 'RECEIVING' });
      expect((await call('GET', '/uploads/no-such-upload')).status).toBe(404);
    });

    describe('from an account that only hands files in', () => {
      const uploader = `${tag}-uploader`;
      const says = 'Your designation may hand in a file';
      beforeAll(async () => {
        await db.user.create({ data: { id: uploader, name: 'Uploader', email: `${uploader}@example.test`, role: 'UPLOADER' } });
      });
      beforeEach(async () => {
        await db.caseAssignment.create({ data: { caseId, userId: uploader, role: 'UPLOAD_ONLY', grantedById: asha } });
        [who, role] = [uploader, 'UPLOADER'];
      });
      const receipts = () => db.uploadReceipt.findMany({ where: { uploadedById: uploader }, orderBy: { receivedAt: 'asc' } });

      it('becomes evidence, and its sender gets a receipt and no word about the file', async () => {
        const bytes = video(PART + 9);
        const id = await sendAll(bytes);
        expect(await call('POST', `/uploads/${id}/finish`)).toMatchObject({ status: 202, data: { state: 'CHECKING', evidence: null } });
        expect(await receipts()).toEqual([]);
        await checkRecording(id);
        expect((await evidence(id))!).toMatchObject({ uploadedById: uploader, sourceType: null });
        expect(await receipts()).toMatchObject([{ caseId, evidenceFileId: id, fileName: 'cctv.mp4', sizeBytes: BigInt(bytes.length), sha256Hash: sha(bytes) }]);
        expect((await call('GET', `/uploads/${id}`)).data).toMatchObject({ state: 'RECORDED', evidence: null });
        expect((await call('GET', `/cases/${caseId}/uploads`)).data.uploads).toMatchObject([{ id, state: 'RECORDED', evidence: null }]);
        // An officer is told about the file, and needs no receipt.
        [who, role] = [asha, 'INSPECTOR'];
        const again = await sendAll(bytes);
        await call('POST', `/uploads/${again}/finish`);
        await checkRecording(again);
        expect((await call('GET', `/uploads/${again}`)).data.evidence).toMatchObject({ id, duplicate: true });
        expect(await db.uploadReceipt.count({ where: { caseId } })).toBe(1);

        // The case holds the file now. The sender cannot tell, and the job may come twice.
        [who, role] = [uploader, 'UPLOADER'];
        const third = await sendAll(bytes);
        await call('POST', `/uploads/${third}/finish`);
        await Promise.all([checkRecording(third), checkRecording(third)]);
        expect((await call('GET', `/uploads/${third}`)).data).toMatchObject({ state: 'RECORDED', problem: null, evidence: null });
        expect((await receipts()).map((one) => [one.evidenceFileId, one.sha256Hash])).toEqual([[id, sha(bytes)], [id, sha(bytes)]]);
      });

      it('comes without a kind or a statement about its collection', async () => {
        for (const more of [{ sourceType: 'SURVEILLANCE' }, { collection: { source: 'recorder of a shop' } }]) {
          expect(await start(video(PART), more)).toMatchObject({ status: 403, message: expect.stringContaining(says) });
        }
        expect(unfinished.size).toBe(0);
        [who, role] = [asha, 'INSPECTOR'];
        await db.caseAssignment.update({ where: { caseId_userId: { caseId, userId: asha } }, data: { role: 'CO_INVESTIGATOR' } });
        role = 'FORENSIC_EXPERT';
        expect(await start(video(PART), { sourceType: 'SURVEILLANCE' })).toMatchObject({ status: 403, message: expect.stringContaining(says) });
        expect((await start(video(PART))).status).toBe(201);
      });

      it('stops with its assignment, and is not open to somebody else', async () => {
        const bytes = video(PART * 2);
        const { data } = await start(bytes);
        await send(data.id, bytes, 1);
        await db.caseAssignment.updateMany({ where: { caseId, userId: uploader }, data: { revokedAt: new Date() } });
        expect((await send(data.id, bytes, 2)).status).toBe(403);
        for (const [method, path] of [['GET', ''], ['POST', '/finish'], ['POST', '/cancel']] as const) expect((await call(method, `/uploads/${data.id}${path}`)).status).toBe(403);
        expect((await start(bytes)).status).toBe(403);
        for (const other of ['ANALYST', 'PROSECUTOR', 'CYBER_SECURITY_HEAD', 'ADMIN']) {
          [who, role] = [asha, other];
          expect([other, (await start(bytes)).status]).toEqual([other, 403]);
        }
      });
    });

    it('is limited in size, in kind and in number', async () => {
      expect((await start(video(100), { sizeBytes: 1024 * 1024 + 1 })).status).toBe(413);
      expect((await start(video(100), { mimeType: 'application/pdf' })).status).toBe(400);
      const text = Buffer.alloc(PART * 2, 'just text ');
      const { data } = await start(text);
      expect(await send(data.id, text, 1)).toMatchObject({ status: 400, message: expect.stringContaining('no video or sound recording') });

      Object.assign(settings, { RECORDING_UPLOADS_PER_OFFICER: 2, RECORDING_UPLOADS_PER_CASE: 3 });
      const together = await Promise.all([start(video(100)), start(video(100)), start(video(100))]);
      expect(together.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
      who = binod;
      expect((await start(video(100))).status).toBe(201);
      expect(await start(video(100))).toMatchObject({ status: 409, message: expect.stringContaining('This case has 3') });
      expect(unfinished.size).toBe(3); // nothing is left of a refused start
    });

    it('can be cancelled, which takes its parts out of the store', async () => {
      const bytes = video(PART * 2);
      const { data } = await start(bytes);
      await send(data.id, bytes, 1);
      storeAway = true;
      expect(await call('POST', `/uploads/${data.id}/cancel`)).toMatchObject({ status: 200, data: { state: 'CANCELLED' } });
      expect(unfinished.size).toBe(1);
      storeAway = false;
      await endOldUploads(async () => {});
      expect(unfinished.size).toBe(0);
      expect((await row(data.id)).cleanedAt).not.toBeNull();
      expect((await send(data.id, bytes, 2)).status).toBe(409);
      expect(audits.map((entry) => entry.metadata?.step)).toContain('upload-cancel');
    });

    it('ends when its time is over, and only then', async () => {
      const bytes = video(PART * 2);
      const { data } = await start(bytes);
      await send(data.id, bytes, 1);
      await endOldUploads(async () => {});
      expect((await row(data.id)).state).toBe('RECEIVING');
      await db.recordingUpload.update({ where: { id: data.id }, data: { endsAt: new Date(Date.now() - 1000) } });
      expect(await send(data.id, bytes, 2)).toMatchObject({ status: 409, message: expect.stringContaining('time for this upload is over') });
      await endOldUploads(async () => {});
      expect(await row(data.id)).toMatchObject({ state: 'EXPIRED', cleanedAt: expect.any(Date) });
      expect(unfinished.size).toBe(0);
      expect(audits).toContainEqual(expect.objectContaining({ action: 'SYSTEM_TASK', resourceId: data.id, metadata: { step: 'upload-expired' } }));
    });

    it('makes no record when the stored bytes are not the ones that were announced', async () => {
      const bytes = video(PART * 2);
      const wrongWhole = await sendAll(bytes, { sha256: sha(Buffer.from('another file')) });
      await call('POST', `/uploads/${wrongWhole}/finish`);
      expect(await checkRecording(wrongWhole)).toEqual({ state: 'FAILED' });

      const swapped = video(PART * 2);
      const wrongPart = await sendAll(swapped);
      unfinished.get((await row(wrongPart)).storeUploadId)!.set(2, Buffer.alloc(PART, 'x'));
      await call('POST', `/uploads/${wrongPart}/finish`);
      expect(await checkRecording(wrongPart)).toEqual({ state: 'FAILED' });

      const short = await sendAll(video(PART * 2 + 7));
      unfinished.get((await row(short)).storeUploadId)!.delete(3);
      await call('POST', `/uploads/${short}/finish`);
      expect(await checkRecording(short)).toEqual({ state: 'FAILED' });

      for (const [id, reason] of [[wrongWhole, 'SHA-256'], [wrongPart, 'Part 2'], [short, 'bytes']] as const) {
        expect((await call('GET', `/uploads/${id}`)).data).toMatchObject({ state: 'FAILED', problem: expect.stringContaining(reason), evidence: null });
        expect(await evidence(id)).toBeNull();
        expect(objects.has((await row(id)).storageKey)).toBe(false);
        expect(audits).toContainEqual(expect.objectContaining({ outcome: 'ERROR', resourceId: id }));
      }
    });

    it('is asked for again when its check never ended, and fails after a day', async () => {
      const id = await sendAll(video(PART));
      await call('POST', `/uploads/${id}/finish`);
      const queued: string[] = [];
      const round = (hours: number) => endOldUploads(async (upload) => void queued.push(upload.id), new Date(Date.now() + hours * 3_600_000));
      await round(1);
      expect(queued).toEqual([]);
      await round(3);
      expect(queued).toEqual([id]);
      expect(await row(id)).toMatchObject({ state: 'CHECKING' });
      await round(30);
      expect(await row(id)).toMatchObject({ state: 'FAILED', evidenceFileId: null });
    });

    it('that the case already holds points to that file and leaves no second copy', async () => {
      const bytes = video(PART * 2);
      const first = await sendAll(bytes);
      await call('POST', `/uploads/${first}/finish`);
      await checkRecording(first);
      const second = await sendAll(bytes);
      await call('POST', `/uploads/${second}/finish`);
      await checkRecording(second);
      expect((await call('GET', `/uploads/${second}`)).data.evidence).toMatchObject({ id: first, duplicate: true });
      expect(objects.has((await row(first)).storageKey)).toBe(true);
      expect(objects.has((await row(second)).storageKey)).toBe(false);
    });

    it('too large for the scanner says so, stays shut, and is still queued for the closed reader', async () => {
      Object.assign(settings, { CLAMAV_HOST: '127.0.0.1', CLAMAV_MAX_MB: 1 / 1024, ALLOW_UNSCANNED_FILES: true });
      const id = await sendAll(video(PART * 2));
      await call('POST', `/uploads/${id}/finish`);
      await checkRecording(id);
      expect((await evidence(id))!).toMatchObject({ scanStatus: 'TOO_LARGE_FOR_SCANNER', scanEngine: null });
      expect((await call('GET', `/uploads/${id}`)).data.evidence).toMatchObject({ scanState: 'TOO_LARGE_FOR_SCANNER', locked: true });
      expect(await jobs('evidence.received', 'evidenceFileId', id)).toBe(1);
    });

    it('cannot be stored as recorded without a file, or as checked before it was whole', async () => {
      const { data } = await start(video(PART));
      const said = async (change: object) => db.recordingUpload.update({ where: { id: data.id }, data: change }).then(() => 'accepted', (error) => `${error} ${JSON.stringify(error)}`);
      expect(await said({ state: 'RECORDED', sentAt: new Date() })).toContain('recording_upload_file_when_recorded');
      expect(await said({ state: 'CHECKING' })).toContain('recording_upload_whole_before_check');
    });
  });
}
