/** The second machine of scripts/prove-outside-change.sh: somebody who works in the database and the file store directly. Throwaway services only. */
import { DeleteObjectCommand, DeleteObjectsCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { networkInterfaces } from 'os';
import { Client } from 'pg';

interface Who { account: string; secret: string }
const store = ({ account, secret }: Who) => new S3Client({
  endpoint: Bun.env.S3_ENDPOINT!, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: account, secretAccessKey: secret }, customUserAgent: 'desk', maxAttempts: 1,
});
const address = () => Object.values(networkInterfaces()).flat().find((item) => item?.family === 'IPv4' && !item.internal)?.address ?? '';

const work: Record<string, (body: any) => Promise<unknown>> = {
  '/address': async () => address(),
  '/sql': async ({ url, statements }: { url: string; statements: string[] }) => {
    const db = new Client({ connectionString: url, application_name: 'psql' });
    await db.connect();
    try {
      for (const statement of statements) await db.query(statement);
      return 'done';
    } finally {
      await db.end();
    }
  },
  '/put': async ({ key, text, ...who }: Who & { key: string; text: string }) => {
    await store(who).send(new PutObjectCommand({ Bucket: Bun.env.S3_BUCKET!, Key: key, Body: text }));
    return 'done';
  },
  '/remove': async ({ keys, ...who }: Who & { keys: string[] }) => {
    const Bucket = Bun.env.S3_BUCKET!;
    if (keys.length === 1) await store(who).send(new DeleteObjectCommand({ Bucket, Key: keys[0]! }));
    else await store(who).send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } }));
    return 'done';
  },
};

Bun.serve({
  port: 8080,
  fetch: async (request) => {
    try {
      return Response.json({ answer: await work[new URL(request.url).pathname]!(await request.json()) });
    } catch (error) {
      return Response.json({ refused: error instanceof Error ? `${error.name}: ${error.message}` : 'refused' });
    }
  },
});
