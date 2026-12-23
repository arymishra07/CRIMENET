/** The real file store behind the same names as the one in memory, and a key of its own to change something past the application. */
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Modules } from './file-store.js';

/** What somebody does who reaches into the store past the application. */
export interface Bare {
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  drop(key: string): Promise<void>;
  under(prefix: string): Promise<string[]>;
}

/** Call it before the modules are replaced. */
export async function realStore(): Promise<{ modules: Modules; bare: Bare }> {
  const [objects, parts, reader, { storeSettings }, { env }] = await Promise.all([
    import('../../src/storage/object-store.js'), import('../../src/storage/parts-store.js'), import('../../src/direct-access/store-reader.js'),
    import('../../src/storage/s3-client.js'), import('../../src/env.js'),
  ]);
  const client = new S3Client(storeSettings);
  const at = (Key: string) => ({ Bucket: env.S3_BUCKET, Key });
  return {
    modules: { objects: { ...objects }, parts: { ...parts }, reader: { ...reader } },
    bare: {
      put: async (key, bytes) => void (await client.send(new PutObjectCommand({ ...at(key), Body: bytes }))),
      get: async (key) => {
        try {
          return Buffer.from(await (await client.send(new GetObjectCommand(at(key)))).Body!.transformToByteArray());
        } catch (error) {
          if ((error as Error).name === 'NoSuchKey') return null;
          throw error;
        }
      },
      drop: async (key) => void (await client.send(new DeleteObjectCommand(at(key)))),
      under: async (prefix) => ((await client.send(new ListObjectsV2Command({ Bucket: env.S3_BUCKET, Prefix: prefix }))).Contents ?? []).map(({ Key }) => Key!),
    },
  };
}
