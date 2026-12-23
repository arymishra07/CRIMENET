/** Settings of the recorder. It runs apart from the application and holds none of its keys. */
import { z } from 'zod';
import { hostOf, isInBoundary } from '../../config/boundary.js';
import type { RawEnv } from '../../config/raw-env.js';

const blank = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);
const text = z.preprocess(blank, z.string().optional());

const schema = z.object({
  RECORDER_DATABASE_URL: z.preprocess(blank, z.url({ protocol: /^postgres(ql)?$/ })),
  /** Folder with the access log of the file store. */
  STORE_LOG_FOLDER: text,
  /** Folder with the log files of the database. */
  DATABASE_LOG_FOLDER: text,
  S3_ENDPOINT: z.preprocess(blank, z.url().optional()),
  S3_BUCKET: text,
  /** tls://host:port or tcp://host:port of a second machine inside the network. */
  RECORDS_FORWARD_TO: z.preprocess(blank, z.url({ protocol: /^(tls|tcp)$/ }).optional()),
  IN_BOUNDARY_HOSTS: text,
});

export interface RecorderSettings {
  databaseUrl: string;
  storeLogFolder?: string;
  databaseLogFolder?: string;
  store?: { endpoint: string; bucket: string };
  forwardTo?: { host: string; port: number; tls: boolean };
}

export function recorderSettings(raw: RawEnv): RecorderSettings {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error(`The recorder cannot start. ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  const env = parsed.data;
  if (env.STORE_LOG_FOLDER && !(env.S3_ENDPOINT && env.S3_BUCKET)) throw new Error('The recorder cannot start. STORE_LOG_FOLDER needs S3_ENDPOINT and S3_BUCKET.');
  const forward = env.RECORDS_FORWARD_TO ? new URL(env.RECORDS_FORWARD_TO) : null;
  if (forward && !isInBoundary(hostOf(env.RECORDS_FORWARD_TO!), env.IN_BOUNDARY_HOSTS)) {
    throw new Error(`The recorder cannot start. RECORDS_FORWARD_TO names ${forward.hostname}, which is not in IN_BOUNDARY_HOSTS. Records never leave the network.`);
  }
  if (forward && !forward.port) throw new Error('The recorder cannot start. RECORDS_FORWARD_TO needs a port.');
  return {
    databaseUrl: env.RECORDER_DATABASE_URL,
    ...(env.STORE_LOG_FOLDER ? { storeLogFolder: env.STORE_LOG_FOLDER, store: { endpoint: env.S3_ENDPOINT!.replace(/\/$/, ''), bucket: env.S3_BUCKET! } } : {}),
    ...(env.DATABASE_LOG_FOLDER ? { databaseLogFolder: env.DATABASE_LOG_FOLDER } : {}),
    ...(forward ? { forwardTo: { host: forward.hostname, port: Number(forward.port), tls: forward.protocol === 'tls:' } } : {}),
  };
}
