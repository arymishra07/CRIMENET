/** One-off preparation of a stack: database migrations, graph constraints, evidence bucket. */
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../src/env.js';
import { readRawEnv } from '../src/config/raw-env.js';
import { accountSettings } from '../src/direct-access/setup/account-settings.js';
import { applyAccounts, migrationUrl } from '../src/direct-access/setup/apply.js';

const raw = readRawEnv();
/** Null: everybody uses the one account of DATABASE_URL and of S3_ACCESS_KEY_ID. */
const accounts = accountSettings(raw);
const ownerUrl = raw.DIRECT_URL || env.DATABASE_URL;

async function run(script: string[], more: Record<string, string> = {}) {
  const proc = Bun.spawn({ cmd: [process.execPath, ...script], env: { ...raw, ...more }, stdout: 'inherit', stderr: 'inherit' });
  if ((await proc.exited) !== 0) throw new Error(`Failed: bun ${script.join(' ')}`);
}

async function ensureBucket() {
  const s3 = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: accounts
      ? { accessKeyId: accounts.S3_ROOT_ACCESS_KEY_ID, secretAccessKey: accounts.S3_ROOT_SECRET_ACCESS_KEY }
      : { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
  });
  try {
    await s3.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status !== 404) throw error;
    await s3.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET }));
  }
  console.log(`Bucket ready: ${env.S3_BUCKET}`);
}

await run(['x', 'prisma', 'migrate', 'deploy'], accounts ? { DIRECT_URL: await migrationUrl(accounts, ownerUrl) } : {});
await run(['run', 'graph:constraints']);
await ensureBucket();
if (accounts) {
  await applyAccounts(accounts, {
    ownerUrl, store: { endpoint: env.S3_ENDPOINT, region: env.S3_REGION, bucket: env.S3_BUCKET }, application: { name: env.S3_ACCESS_KEY_ID, secret: env.S3_SECRET_ACCESS_KEY },
  });
  console.log('Separate accounts ready.');
} else {
  console.log('One shared account for the database and one for the file store: a direct change could not be traced to a person. See docs/direct-access.md.');
}
if (env.AUTH_DEV_LOGIN && env.NODE_ENV !== 'production') {
  const { default: prisma } = await import('../src/lib/db.js');
  const { ensureDevAccounts } = await import('../src/auth/dev-accounts.js');
  await ensureDevAccounts(prisma);
  await prisma.$disconnect();
  console.log('Sample sign-in accounts ready.');
}
if (env.BOOTSTRAP_ADMIN_EMAIL) {
  const { default: prisma } = await import('../src/lib/db.js');
  const { inviteFirstAdmin } = await import('../src/auth/first-admin.js');
  const outcome = await inviteFirstAdmin(prisma, env.BOOTSTRAP_ADMIN_EMAIL);
  await prisma.$disconnect();
  console.log(outcome === 'invited' ? 'Administrator invitation created.' : 'Administrator already invited.');
}
process.exit(0);
