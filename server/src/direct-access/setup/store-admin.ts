/**
 * Accounts of the file store. The store (versitygw) keeps them itself; its admin calls are signed PATCH requests on the
 * same address as the files: https://github.com/versity/versitygw/blob/v1.12.0/s3api/admin-router.go
 */
import { S3Client, DeleteBucketPolicyCommand, GetBucketAclCommand, GetBucketPolicyCommand, HeadBucketCommand, PutBucketPolicyCommand } from '@aws-sdk/client-s3';
import { createHash } from 'crypto';
import type { AccountSettings } from './account-settings.js';

export interface StoreAdmin { endpoint: string; region: string; bucket: string; rootKey: string; rootSecret: string }

const escapeXml = (value: string) =>
  value.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

const clientOf = (admin: StoreAdmin) => new S3Client({
  endpoint: admin.endpoint, region: admin.region, forcePathStyle: true,
  credentials: { accessKeyId: admin.rootKey, secretAccessKey: admin.rootSecret },
});

async function adminCall(admin: StoreAdmin, path: string, query: Record<string, string> = {}, body = ''): Promise<string> {
  const url = new URL(admin.endpoint);
  const signer = await clientOf(admin).config.signer({
    name: 'sigv4', signingName: 's3', signingRegion: admin.region, properties: {},
  });
  const request = await signer.sign({
    method: 'PATCH', protocol: url.protocol, hostname: url.hostname, path, query, body,
    ...(url.port ? { port: Number(url.port) } : {}),
    headers: { host: url.host, 'x-amz-content-sha256': createHash('sha256').update(body).digest('hex') },
  });
  const search = new URLSearchParams(query).toString();
  const answer = await fetch(`${url.origin}${path}${search ? `?${search}` : ''}`, {
    method: 'PATCH', headers: request.headers, ...(body ? { body } : {}),
  });
  const text = await answer.text();
  if (!answer.ok) throw new Error(`The file store refused ${path}: ${answer.status} ${/<Code>([^<]+)/.exec(text)?.[1] ?? ''}`.trim());
  return text;
}

export async function listStoreAccounts(admin: StoreAdmin): Promise<string[]> {
  const text = await adminCall(admin, '/list-users');
  return [...text.matchAll(/<Access>([^<]*)<\/Access>/g)].map((m) => m[1]!);
}

/** An ordinary account: it may do only what the policy of the bucket gives it. An existing one gets the new secret, if it is new. */
export async function putStoreAccount(admin: StoreAdmin, name: string, secret: string): Promise<void> {
  const works = await clientOf({ ...admin, rootKey: name, rootSecret: secret }).send(new HeadBucketCommand({ Bucket: admin.bucket })).then(() => true, () => false);
  if (works) return;
  if ((await listStoreAccounts(admin)).includes(name)) {
    await adminCall(admin, '/update-user', { access: name },
      `<MutableProps><Secret>${escapeXml(secret)}</Secret><Role>user</Role></MutableProps>`);
    return;
  }
  await adminCall(admin, '/create-user', {},
    `<Account><Access>${escapeXml(name)}</Access><Secret>${escapeXml(secret)}</Secret><Role>user</Role></Account>`);
}

export const removeStoreAccount = (admin: StoreAdmin, name: string) => adminCall(admin, '/delete-user', { access: name });

/** Whoever owns the bucket may change its policy, so it belongs to the root key and to no account in daily use. */
export async function ownByRoot(admin: StoreAdmin): Promise<void> {
  const { Owner } = await clientOf(admin).send(new GetBucketAclCommand({ Bucket: admin.bucket }));
  if (Owner?.ID !== admin.rootKey) await adminCall(admin, '/change-bucket-owner', { bucket: admin.bucket, owner: admin.rootKey });
}

export type StoreRight = 'READ' | 'WRITE' | 'REPAIR' | 'LIST';

const RIGHTS: Record<StoreRight, { object: string[]; bucket: string[] }> = {
  READ: { object: ['s3:GetObject'], bucket: ['s3:ListBucket'] },
  // The application writes files and reads them. What it may remove is named in applyStoreAccounts.
  WRITE: { object: ['s3:GetObject', 's3:PutObject', 's3:AbortMultipartUpload', 's3:ListMultipartUploadParts'], bucket: ['s3:ListBucket'] },
  REPAIR: { object: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], bucket: ['s3:ListBucket'] },
  LIST: { object: [], bucket: ['s3:ListBucket'] },
};

export interface StoreGrant { name: string; right: StoreRight; mayRemoveUnder?: string[] }
interface Statement { Effect: string; Principal: { AWS: string[] } | string; Action: string[]; Resource: string[] }
export interface Policy { Version: string; Statement: Statement[] }

function statementsOf(bucket: string, { name, right, mayRemoveUnder }: StoreGrant): Statement[] {
  const allow = (Action: string[], Resource: string): Statement[] =>
    Action.length ? [{ Effect: 'Allow', Principal: { AWS: [name] }, Action, Resource: [`arn:aws:s3:::${bucket}${Resource}`] }] : [];
  return [
    ...allow(RIGHTS[right].object, '/*'), ...allow(RIGHTS[right].bucket, ''),
    ...(mayRemoveUnder ?? []).flatMap((place) => allow(['s3:DeleteObject'], `/${place}*`)),
  ];
}

/** The policy with these accounts as given and without the ended ones. Statements of other accounts stay. */
export function changedPolicy(bucket: string, before: Policy | null, grants: StoreGrant[], ended: string[] = []): Policy {
  const replaced = new Set([...grants.map((grant) => grant.name), ...ended]);
  const others = (before?.Statement ?? []).filter((item) => typeof item.Principal === 'string' || !item.Principal.AWS.every((name) => replaced.has(name)));
  return { Version: '2012-10-17', Statement: [...others, ...grants.flatMap((grant) => statementsOf(bucket, grant))] };
}

const sorted = (policy: Policy | null) => (policy?.Statement ?? []).map((item) => JSON.stringify([item.Effect, item.Principal, item.Action, item.Resource])).sort();

async function readPolicy(admin: StoreAdmin): Promise<Policy | null> {
  try {
    const answer = await clientOf(admin).send(new GetBucketPolicyCommand({ Bucket: admin.bucket }));
    return answer.Policy ? JSON.parse(answer.Policy) as Policy : null;
  } catch (error) {
    if (error instanceof Error && error.name === 'NoSuchBucketPolicy') return null;
    throw error;
  }
}

export async function changeGrants(admin: StoreAdmin, grants: StoreGrant[], ended: string[] = []): Promise<void> {
  const before = await readPolicy(admin);
  const policy = changedPolicy(admin.bucket, before, grants, ended);
  if (JSON.stringify(sorted(policy)) === JSON.stringify(sorted(before))) return;
  if (policy.Statement.length === 0) {
    await clientOf(admin).send(new DeleteBucketPolicyCommand({ Bucket: admin.bucket }));
    return;
  }
  await clientOf(admin).send(new PutBucketPolicyCommand({ Bucket: admin.bucket, Policy: JSON.stringify(policy) }));
}

/** The accounts of the stack itself. The one of the application keeps its name, and stops being the root key. */
export async function applyStoreAccounts(admin: StoreAdmin, settings: AccountSettings, application: { name: string; secret: string }): Promise<void> {
  await putStoreAccount(admin, application.name, application.secret);
  await putStoreAccount(admin, settings.S3_DOCUMENTS_ACCESS_KEY_ID, settings.S3_DOCUMENTS_SECRET_ACCESS_KEY);
  await putStoreAccount(admin, settings.S3_BACKUP_ACCESS_KEY_ID, settings.S3_BACKUP_SECRET_ACCESS_KEY);
  await ownByRoot(admin);
  await changeGrants(admin, [
    // An FIR that never became evidence, what is still in quarantine, and working copies. No original of a case.
    { name: application.name, right: 'WRITE', mayRemoveUnder: ['intake/', 'quarantine/', 'working/'] },
    { name: settings.S3_DOCUMENTS_ACCESS_KEY_ID, right: 'READ' },
    { name: settings.S3_BACKUP_ACCESS_KEY_ID, right: 'READ' },
  ]);
}
