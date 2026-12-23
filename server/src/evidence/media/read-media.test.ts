/** What a reading leaves in the store: exact times, marks that say "made from", and reasons instead of silence. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { otherBytes, workingCopies } from '../../../test/helpers/working-copies.js';
import { OtherBytes } from '../copies/checked-stream.js';

const SHA = 'a'.repeat(64);
const file = { id: 'ev-1', caseId: 'case-1', storageKey: 'original.mp4', sha256Hash: SHA, sizeBytes: 5_000n };
const track = {
  index: 0, kind: 'video', codec: 'h264', timeBase: '1/90000', startPts: 0, durationPts: 90000, width: 320, height: 240, rotation: 0,
  frames: 3, firstPts: 0, lastPts: 9000, shortestGap: 3000, longestGap: 6000, variableRate: true,
};
const answers: Record<string, any> = {};
let status = 200;
const asked: Array<{ url: string; body: any }> = [];
const readings: any[] = [];
const frames: any[] = [];
const artifacts: any[] = [];
const reviews: string[] = [];
const stages: Array<Record<string, any>> = [];

/** What test/integration/stored-copies.test.ts shows for a copy that is not what was received: it is made again, and here again wrong. */
mock.module('../copies/working-copy.js', () => ({
  ...workingCopies(),
  withRecording: async (id: string, use: (copy: object) => Promise<unknown>) =>
    use({ storageKey: `working/${id}/copy.mp4`, sha256: SHA }).catch((error: unknown) => (error instanceof OtherBytes ? otherBytes() : Promise.reject(error))),
}));
mock.module('../../env.js', () => ({ env: { DOCUMENT_ANALYSIS_SERVICE_URL: 'http://docs.test', INTERNAL_SERVICE_KEY: 'k' } }));
mock.module('../../utils/fetch.js', () => ({
  safeFetch: async (url: string, init: { body: string }) => {
    asked.push({ url, body: JSON.parse(init.body) });
    if (status === 0) throw new Error('no route to host');
    const answer = answers[url.split('/').at(-1)!];
    return Response.json(status === 200 ? answer : { detail: 'The recording is damaged' }, { status });
  },
}));
mock.module('../../utils/artifact.js', () => ({
  keepMadeFile: async () => {},
  createAndAnchorArtifact: async (id: string, kind: string, content: string | Buffer, tool: string, version: string, params: object) =>
    void artifacts.push({ id, kind, content: content.toString(), tool, version, params }),
}));
mock.module('../../inngest/steps/anchor-original.step.js', () => ({ anchorOriginalStep: async () => {} }));
mock.module('../../lib/db.js', () => ({
  default: {
    evidenceFile: {
      findUnique: async () => file,
      update: async ({ data }: any) => void reviews.push(data.processingStatus),
    },
    mediaReading: {
      createMany: async ({ data }: any) => {
        for (const row of data) if (!readings.some((r) => r.readerVersion === row.readerVersion)) readings.push({ id: 'r-1', ...row });
      },
      findUnique: async ({ where }: any) => readings.find((r) => r.readerVersion === where.evidenceFileId_readerVersion.readerVersion) ?? null,
    },
    mediaFrame: { createMany: async ({ data }: any) => void frames.push(...data) },
    evidenceStageLog: {
      findFirst: async () => null,
      create: async ({ data }: any) => (stages.push(data), { id: stages.length - 1 }),
      update: async ({ where, data }: any) => void Object.assign(stages[where.id]!, data),
    },
  },
}));

const { mediaPipeline } = await import('../../inngest/pipelines/media.pipeline.js');
const run = () =>
  mediaPipeline({
    event: { data: { evidenceFileId: 'ev-1' } },
    step: { run: async (_name: string, work: () => Promise<unknown>) => work() },
  });
const outcome = (stage: string) => stages.filter((s) => s.stage === stage).at(-1);

beforeEach(() => {
  answers.read = {
    sha256: SHA, tool: 'FFmpeg', toolVersion: '8.1.4', container: 'mp4', duration: '1.0', tracks: [track], audio: 'ABSENT', problems: [],
    clocks: [{ place: 'file', field: 'creation_time', value: '2026-11-02T14:33:21', zone: null }], frameTimes: [0, 3000, 9000],
  };
  answers.pictures = {
    sha256: SHA, toolVersion: '8.1.4', method: 'EVERY_SECOND', step: 1, partly: false,
    frames: [{ pts: 0, hash: 'b'.repeat(64), detail: 12 }], overview: Buffer.from('png').toString('base64'), overviewPts: [0],
  };
  status = 200;
  for (const list of [asked, readings, frames, artifacts, reviews, stages]) list.length = 0;
});

describe('reading a stored recording', () => {
  test('keeps the time base, every time stamp and the raw clock', async () => {
    await run();
    expect(readings).toHaveLength(1);
    expect(readings[0]).toMatchObject({ caseId: 'case-1', readerVersion: 'FFmpeg 8.1.4, reader 2' });
    expect(readings[0].report.tracks[0]).toMatchObject({ timeBase: '1/90000', variableRate: true });
    expect(readings[0].report.clocks[0]).toEqual({ place: 'file', field: 'creation_time', value: '2026-11-02T14:33:21', zone: null });
    expect(readings[0].report.audio).toBe('ABSENT');
    expect(JSON.parse(artifacts[0].content)).toEqual({ madeFrom: SHA, track: 0, timeBase: '1/90000', pts: [0, 3000, 9000] });
    expect(frames).toEqual([{ readingId: 'r-1', pts: 0n, hash: 'b'.repeat(64), detail: 12 }]);
    expect(reviews).toEqual([]);
  });

  test('what is made from it is stored apart and marked so; the service is only given the working copy, and what has to be in it', async () => {
    await run();
    expect(artifacts.map((a) => a.kind)).toEqual(['FRAME_TIMES', 'MEDIA_OVERVIEW']);
    for (const made of artifacts) expect(made).toMatchObject({ id: 'ev-1', tool: 'FFmpeg', params: { madeFrom: SHA } });
    expect(asked.map((a) => a.body)).toEqual([{ storageKey: 'working/ev-1/copy.mp4', sha256: SHA }, { storageKey: 'working/ev-1/copy.mp4', sha256: SHA }]);
  });

  test('reading it again with the same reader adds no second reading', async () => {
    await run();
    await run();
    expect(readings).toHaveLength(1);
  });

  test('a damaged file fails with its reason and is not asked for again', async () => {
    status = 422;
    const error = await run().then(() => null, (e: Error) => e);
    expect(error).toMatchObject({ name: 'NonRetriableError', message: 'The recording is damaged' });
    expect(outcome('MEDIA_READ')).toMatchObject({ status: 'ERROR', error: 'The recording is damaged' });
    expect(readings).toEqual([]);
    expect(outcome('MEDIA_PICTURES')).toBeUndefined();
  });

  test.each([[0], [500], [503]])('a service that failed (%d) is tried again', async (code) => {
    status = code;
    const error = await run().then(() => null, (e: Error) => e);
    expect(error).toMatchObject({ name: 'AppError', statusCode: 503 });
    expect(outcome('MEDIA_READ')).toMatchObject({ status: 'ERROR' });
  });

  test('a recording that took too long is an error, not an empty result', async () => {
    status = 504;
    await expect(run()).rejects.toMatchObject({ name: 'NonRetriableError' });
    expect(outcome('MEDIA_READ')).toMatchObject({ status: 'ERROR' });
  });

  test('an answer about other bytes, or in an unknown form, is not kept', async () => {
    answers.read.sha256 = 'c'.repeat(64);
    await expect(run()).rejects.toThrow('no longer matches the fingerprint');
    answers.read.sha256 = SHA;
    status = 409;
    await expect(run()).rejects.toThrow('no longer matches the fingerprint');
    status = 200;
    answers.read = { ...answers.read, sha256: SHA, tracks: [{ ...track, timeBase: '1/0' }] };
    await expect(run()).rejects.toThrow('a form this server does not know');
    expect(readings).toEqual([]);
  });

  test('without pictures the reading stands, and the file asks for a review', async () => {
    delete answers.pictures;
    await run();
    expect(readings).toHaveLength(1);
    expect(outcome('MEDIA_PICTURES')).toMatchObject({ status: 'ERROR' });
    expect(reviews).toEqual(['NEEDS_REVIEW']);
  });

  test('a recording that could be read only in part asks for a review', async () => {
    answers.read.problems = ['PARTLY_UNREADABLE'];
    await run();
    expect(reviews).toEqual(['NEEDS_REVIEW']);
  });
});
