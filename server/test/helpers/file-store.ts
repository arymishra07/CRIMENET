/**
 * The file store for tests that follow a file through its three places. In memory unless `real()` is asked for. Every
 * read, write and removal is noted, and a test can let the process die before or after one of them: what comes later in
 * that job, its clean-up included, then never happens.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

type ObjectStore = typeof import('../../src/storage/object-store.js');
type PartsStore = Pick<typeof import('../../src/storage/parts-store.js'), 'storedSize' | 'dropObject'>;
type StoreReader = typeof import('../../src/direct-access/store-reader.js');
export interface Modules { objects: ObjectStore; parts: PartsStore; reader: StoreReader }

const collect = async (body: Readable | Buffer): Promise<Buffer> => {
  if (Buffer.isBuffer(body)) return body;
  const chunks: Buffer[] = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
};
const gone = () => Object.assign(new Error('The specified key does not exist.'), { name: 'NoSuchKey' });
const hash = (kind: string, bytes: Buffer) => createHash(kind).update(bytes).digest('hex');

export function inMemory(files = new Map<string, { bytes: Buffer; changedAt: Date }>()): Modules & { files: typeof files } {
  // Loaded late, so that a test can replace the database first.
  const announced = async <T>(key: string, kind: 'WRITE' | 'DELETE', act: () => Promise<T>) => (await import('../../src/storage/announced-write.js')).announced(key, kind, act);
  const bytesOf = (key: string) => {
    const file = files.get(key);
    if (!file) throw gone();
    return file.bytes;
  };
  const remove = async (key: string) => void files.delete(key);
  return {
    files,
    objects: {
      uploadStream: (key, body) => announced(key, 'WRITE', async () => {
        const bytes = await collect(body);
        files.set(key, { bytes, changedAt: new Date() });
        return key;
      }),
      downloadStream: async (key) => Readable.from([bytesOf(key)], { objectMode: false }),
      downloadRange: (key, start, end) => Readable.from([bytesOf(key).subarray(start, end + 1)], { objectMode: false }),
      downloadAsBuffer: async (key) => bytesOf(key),
      getPresignedDownloadUrl: async (key) => `http://127.0.0.1/${key}`,
      removeStored: async (key) => {
        if (!/^(?:intake|quarantine|working)\/[^/]+\/[^/]+$/.test(key)) throw new Error('An original is never removed.');
        await announced(key, 'DELETE', () => remove(key));
      },
    },
    parts: { storedSize: async (key) => files.get(key)?.bytes.length ?? null, dropObject: (key) => announced(key, 'DELETE', () => remove(key)) },
    reader: {
      hashStoredFile: async (key) => {
        const file = files.get(key);
        return file ? { state: 'READ', sha256: hash('sha256', file.bytes), sha512: hash('sha512', file.bytes), size: BigInt(file.bytes.length), changedAt: file.changedAt } : { state: 'MISSING' };
      },
      listStored: async (after) => ({
        objects: [...files].filter(([key]) => !after || key > after).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, { bytes, changedAt }]) => ({ key, size: BigInt(bytes.length), changedAt })),
        last: null,
      }),
    },
  };
}

type Step = `${'before' | 'after'} ${'read' | 'write' | 'remove'}`;

export function watched(store: Modules) {
  const log: string[] = [];
  let end: { step: Step; under: string; reached: () => void } | null = null;
  const dies = (step: Step, key: string) => {
    if (end?.step !== step || !key.startsWith(end.under)) return false;
    end.reached();
    end = null;
    return true;
  };
  // The real `downloadAsBuffer` calls the replaced `downloadStream`: that is still one read.
  const inside = new AsyncLocalStorage<boolean>();
  const step = async <T>(act: 'read' | 'write' | 'remove', key: string, work: () => Promise<T>): Promise<T> => {
    if (inside.getStore()) return work();
    log.push(`${act} ${key}`);
    if (dies(`before ${act}`, key)) return new Promise<never>(() => {});
    const result = await inside.run(true, work);
    return dies(`after ${act}`, key) ? new Promise<never>(() => {}) : result;
  };
  const { objects, parts, reader } = store;
  const modules: Modules = {
    objects: {
      uploadStream: (key, body, type) => step('write', key, () => objects.uploadStream(key, body, type)),
      downloadStream: (key) => step('read', key, () => objects.downloadStream(key)),
      downloadRange: objects.downloadRange,
      downloadAsBuffer: (key) => step('read', key, () => objects.downloadAsBuffer(key)),
      getPresignedDownloadUrl: objects.getPresignedDownloadUrl,
      removeStored: (key) => step('remove', key, () => objects.removeStored(key)),
    },
    parts: { storedSize: parts.storedSize, dropObject: (key) => step('remove', key, () => parts.dropObject(key)) },
    reader: { hashStoredFile: (key) => step('read', key, () => reader.hashStoredFile(key)), listStored: reader.listStored },
  };
  return {
    ...modules,
    log,
    /** Runs a job up to this step and leaves it there for good, as if the server had been switched off. */
    dieAt: async (step: Step, under: string, job: () => Promise<unknown>): Promise<void> => {
      const reached = new Promise<void>((resolve) => { end = { step, under, reached: resolve }; });
      const finished = job().then((result) => { throw new Error(`The job ended before "${step} ${under}": ${JSON.stringify(result)}`); });
      await Promise.race([reached, finished]);
    },
  };
}
