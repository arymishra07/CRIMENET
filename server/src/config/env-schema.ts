/**
 * Server settings — schema layer (pure, no side effects, safe to import from tests and tools).
 * `src/env.ts` loads the environment, validates it with this schema and exits on failure.
 * Every key here must be documented in the root `.env.example` (guarded by `test/env.test.ts`).
 */
import { z } from 'zod';
import { stripPlaceholders } from './raw-env.js';
import { hostOf, isHostList, isInBoundary } from './boundary.js';
import { CLAUDE_MODEL_NAMES, isFeatureList, SECOND_READER_FEATURES } from './claude-models.js';
import { privateProfileProblems } from './private-profile.js';
import { readSecretList } from './change-secret.js';
import type { RawEnv } from './raw-env.js';

export const stringbool = () => z.enum(['true', 'false', '1', '0', 'yes', 'no', 'on', 'off']).transform(val => ['true', '1', 'yes', 'on'].includes(val.toLowerCase())).or(z.boolean());

/** The names a browser has for this computer. Any other address can be reached by someone else. */
function isThisComputer(address: string): boolean {
  if (!URL.canParse(address)) return false;
  return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(address).hostname);
}

export const envSchema = z.object({
  // ── Database ────────────────────────────────────────────────────────────────
  DATABASE_URL: z.string().url('DATABASE_URL must be a valid connection URL'),

  // ── Better Auth ─────────────────────────────────────────────────────────────
  BETTER_AUTH_SECRET: z.string().min(16, 'BETTER_AUTH_SECRET must be at least 16 characters'),
  /** Newest first, `2:<value>,1:<value>`. BETTER_AUTH_SECRET then stays what was in use before the list. */
  BETTER_AUTH_SECRETS: z.string().transform((list, ctx) => {
    const secrets = readSecretList(list);
    if (!secrets) ctx.addIssue({ code: 'custom', message: 'must be <number>:<value>, comma separated, newest first, each number once and each value at least 32 characters' });
    return secrets ?? [];
  }).optional(),
  /** Written by scripts/setup-env.ts and scripts/change-secret.ts. */
  BETTER_AUTH_SECRET_SET_ON: z.iso.date('BETTER_AUTH_SECRET_SET_ON must be a date like 2026-12-31').optional(),
  BETTER_AUTH_URL: z.string().url('BETTER_AUTH_URL must be a valid URL'),
  BETTER_AUTH_COOKIE_PREFIX: z.string().optional().default('crimenet'),
  AUTH_PROVIDERS: z.string().default('google'),
  REQUIRE_MFA: stringbool().default(true),
  /** Never more often than monthly, so that the reminder has room, and never less often than yearly. */
  SECOND_FACTOR_MAX_DAYS: z.coerce.number().int().min(30).max(365).default(90),
  SESSION_MAX_HOURS: z.coerce.number().positive().default(12),
  SESSION_IDLE_MINUTES: z.coerce.number().positive().default(30),

  /** Sample sign-in accounts. Refused in production and wherever an address is not this computer's own. */
  AUTH_DEV_LOGIN: stringbool().default(false),

  /** Opens files no virus scanner has looked at. The server refuses to start with this in production. */
  ALLOW_UNSCANNED_FILES: stringbool().default(false),
  EVIDENCE_MAX_MB: z.coerce.number().int().min(1).default(500),
  /** An FIR given before its case is removed when no case has been registered with it by then. */
  FIR_INTAKE_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(72),
  /** A longer time between a file's own time, or its collection, and its upload has to be explained. */
  EVIDENCE_GAP_HOURS: z.coerce.number().int().min(1).default(72),
  /** A file time this many days before the offence has to be explained. */
  EVIDENCE_BEFORE_OFFENCE_DAYS: z.coerce.number().int().min(1).default(365),
  /** Recordings sent in parts. An S3 store takes parts of 5 MB to 5 GB, and at most 10,000 of them. */
  RECORDING_MAX_MB: z.coerce.number().int().min(1).default(10_240),
  /** false: recordings are never played, only shown as single pictures. */
  MEDIA_PLAYING_COPY: stringbool().default(true),
  RECORDING_PART_MB: z.coerce.number().int().min(5).max(64).default(16),
  RECORDING_UPLOAD_HOURS: z.coerce.number().int().min(1).max(720).default(72),
  RECORDING_UPLOADS_PER_OFFICER: z.coerce.number().int().min(1).default(3),
  RECORDING_UPLOADS_PER_CASE: z.coerce.number().int().min(1).default(10),

  // ── Admin & Bootstrap ─────────────────────────────────────────────────────────
  BOOTSTRAP_ADMIN_EMAIL: z.string().email().optional(),
  INVITE_TTL_HOURS: z.coerce.number().default(72),

  // ── Perimeter ─────────────────────────────────────────────────────────────────
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  TRUST_PROXY: stringbool().default(false),

  // ── OIDC ────────────────────────────────────────────────────────────────────
  OIDC_ISSUER: z.string().url().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  OIDC_SCOPES: z.string().optional(),

  // ── Google OAuth ─────────────────────────────────────────────────────────────
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /**
   * Restrict sign-in to this Google Workspace domain (the `hd` OAuth param).
   * Set to your agency domain in production (e.g. "police.gov.in").
   * In dev/demo, can be any string — the hd check is still enforced by Google
   * only if the account belongs to a Workspace; personal accounts are rejected
   * unless you set hd=* (not recommended for production).
   */
  ALLOWED_GOOGLE_WORKSPACE_DOMAIN: z.string().optional(),
  ALLOWED_EMAIL_DOMAINS: z.string().optional(),

  // ── Pinecone ───────────────────────────────────────────────────────────────
  PINECONE_API_KEY: z.string().optional(),
  PINECONE_INDEX_NAME: z.string().optional(),
  PINECONE_FACE_INDEX_NAME: z.string().default('crimenet-face-index'),
  

  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  EMBEDDING_DIM: z.coerce.number().int().min(1).default(1536),
  /** Length of a face embedding; must match FACE_MATCH_ENGINE. */
  FACE_EMBEDDING_DIM: z.coerce.number().int().min(1).default(128),
  EMBEDDING_BASE_URL: z.string().optional(),
  FACE_MATCH_ENGINE: z.string().default('opencv_sface'),
    FACE_MODEL_LICENSE_ACK: stringbool().default(false),
    FACE_RESTORE: z.enum(['off', 'advisory']).default('off'),
  FACE_MATCH_ENGINE_VERSION: z.string().default('2021dec'),

  // ── Face Recognition Service ──
  FACE_RECOGNITION_SERVICE_URL: z.string().url().default('http://localhost:8001'),

  // 📸 Document Enhancement Service 📸
  DOCUMENT_ANALYSIS_SERVICE_URL: z.string().url().default('http://localhost:8002'),

  // 🕵️‍♂️ NER Service 🕵️‍♂️
  NER_SERVICE_URL: z.string().url().default('http://localhost:8000'),

  /** The services of the local stack that were started: names, faces, recorder, or none. Not set: all of them. */
  OPTIONAL_PARTS: z.string().optional(),

  // ── Internal Service Auth ──
  INTERNAL_SERVICE_KEY: z.string().min(32, 'INTERNAL_SERVICE_KEY must be at least 32 characters'),
  /** Only while the key is being changed: the services accept it as well. This server never sends it. */
  INTERNAL_SERVICE_KEY_PREVIOUS: z.string().min(32, 'INTERNAL_SERVICE_KEY_PREVIOUS must be at least 32 characters').optional(),

  // ── OpenAI ───────────────────────────────────────────────────────────────────
  LLM_API_KEY: z.string().optional(),
  EMBEDDING_API_KEY: z.string().optional(),
  LLM_BASE_URL: z.string().optional(),
  LLM_MODEL_FAST: z.string().default('gpt-4o-mini'),
  LLM_MODEL_STRONG: z.string().default('gpt-4o'),
  /** `fallback`: the model is asked only where the case files hold nothing, and never in the background. */
  LLM_USE: z.enum(['first', 'fallback']).default('first'),

  // ── Second reader: off until every one of these is set, see docs/implementation/M20.md ──
  ANTHROPIC_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.enum(CLAUDE_MODEL_NAMES).default('claude-opus-5-6'),
  CLAUDE_FEATURES: z.string().refine(isFeatureList, `only ${SECOND_READER_FEATURES.join(' and ')}, comma separated`).default(''),
  CLAUDE_SEND_PICTURES: stringbool().default(false),
  /** US dollars in a calendar month. `none` has to be written out by the owner. */
  CLAUDE_MONTHLY_LIMIT_USD: z.string().regex(/^(?:none|\d{1,6}(?:\.\d{1,2})?)$/, 'an amount in US dollars such as 20 or 12.50, or the word none').default('0'),

  // ── Egress & Data Classification ──────────────────────────────────────────
  EGRESS_MODE: z.enum(['open', 'restricted', 'airgapped']).default('restricted'),
  // Comma-separated extra hostnames permitted in restricted/airgapped mode (e.g. local vLLM host)
  EGRESS_ALLOWLIST: z.string().optional(),
  // NONE is the agency profile: no case data goes to a host outside the network, whatever the case.
  EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS: z.enum(['NONE', 'ROUTINE', 'SENSITIVE', 'RESTRICTED']).default('NONE'),
  IN_BOUNDARY_HOSTS: z.string().refine(isHostList, 'only host names, comma separated: no scheme, port, path or *').optional(),
  VECTOR_STORE: z.enum(['pgvector', 'pinecone']).default('pgvector'),
  RERANKER_PROVIDER: z.enum(['pinecone', 'http', 'none']).default('none'),
  RERANKER_BASE_URL: z.string().optional(),

  // ── Storage (S3 / R2) ──────────────────────────────────────────────────────
  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string().default('auto'),
  S3_FORCE_PATH_STYLE: stringbool().default(true),
  S3_SSE: z.enum(['AES256', 'aws:kms']).optional(),
  S3_BUCKET: z.string().min(1, 'S3_BUCKET is required'),
  S3_ACCESS_KEY_ID: z.string().min(1, 'S3_ACCESS_KEY_ID is required'),
  S3_SECRET_ACCESS_KEY: z.string().min(1, 'S3_SECRET_ACCESS_KEY is required'),
  S3_PUBLIC_URL: z.string().url().optional(),
  
  CLAMAV_HOST: z.string().optional(),
  /** What the scanner is set up to take. ClamAV skips larger files and answers OK, and cannot take 2 GB at all. */
  CLAMAV_MAX_MB: z.coerce.number().int().min(1).max(2047).default(100),
  CLAMAV_IS_STAND_IN: stringbool().default(false),

  // ── Server ───────────────────────────────────────────────────────────────────
  PORT: z
    .string()
    .optional()
    .default('4000')
    .transform((v) => parseInt(v, 10))
    .pipe(z.number().int().min(1).max(65535)),

  CLIENT_URL: z.string().url('CLIENT_URL must be a valid URL').optional().default('http://localhost:3000'),

  // ── Gateway Auth ─────────────────────────────────────────────────────────────
  GATEWAY_SECRET_TOKEN: z.string().min(1, 'GATEWAY_SECRET_TOKEN is required'),

  // ── Node env ─────────────────────────────────────────────────────────────────
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .optional()
    .default('development'),
  /** `private`: an agency's own installation. The server then refuses to start while anything it needs is missing. */
  DEPLOYMENT_PROFILE: z.enum(['standard', 'private']).default('standard'),

  // ── Neo4j ─────────────────────────────────────────────────────────────────────
  NEO4J_URI: z.string().url().optional().default('bolt://localhost:7687'),
  NEO4J_USER: z.string().optional().default('neo4j'),
  NEO4J_PASSWORD: z.string().optional().default('password'),

  // ── LLM Harness (nl-query agentic pipeline) ─────────────────────
  LLM_MAX_RETRIES: z.string().optional().default('2').transform((v) => parseInt(v, 10)).pipe(z.number().int().min(0).max(5)),
  LLM_TIMEOUT_MS: z.string().optional().default('20000').transform((v) => parseInt(v, 10)).pipe(z.number().int().min(1000)),
  RAG_PIPELINE_MODE: z.enum(['legacy', 'agentic']).default('agentic'),
  RAG_LONGCONTEXT_TOKENS: z.string().optional().default('100000'),
  CHAT_RETENTION_DAYS: z.coerce.number().int().default(365),
  RAG_RERANK_ENABLED: stringbool().default(true),
  RAG_RERANK_MODEL: z.string().default('pinecone-rerank-v0'),
  RAG_RERANK_TOP_N: z.coerce.number().int().default(5),

  // ── Hybrid Search ──────────────────────────────────────────────────────────
  PINECONE_HYBRID_INDEX_NAME: z.string().optional(),
  RAG_HYBRID_SEARCH_ENABLED: stringbool().default(false),
  RAG_HYBRID_ALPHA: z.coerce.number().default(0.5),

  // ── New Services & Configs ──────────────────────────────────
  LEDGER_SERVICE_URL: z.string().url().default('http://localhost:3002'),
  
  INNGEST_BASE_URL: z.string().url().optional().default('http://localhost:8288'),
  INNGEST_EVENT_KEY: z.string().optional().default('local'),
  INNGEST_SIGNING_KEY: z.string().optional().default('local'),
  INNGEST_DEV: stringbool().optional(),

  DB_POOL_MAX: z.coerce.number().int().default(10),
  STORED_CHECK_MB_PER_RUN: z.coerce.number().int().min(1).default(512),
  WORKING_COPY_DAYS: z.coerce.number().int().min(1).default(30),
  DB_SSL: stringbool().default(false),

  ADMIN_CASE_ACCESS: stringbool().default(false),

  // ── P22: Export signing (Ed25519) ─────────────────────────────────────────
  // base64-encoded 64-byte Ed25519 private key. Generate with:
  //   node -e "const c=require('crypto');const k=c.generateKeyPairSync('ed25519');
  //            console.log(k.privateKey.export({type:'pkcs8',format:'der'}).toString('base64'))"
  // In tests, an ephemeral key is generated in-process.
  EXPORT_SIGNING_PRIVATE_KEY: z.string().optional(), // Optional — if absent, export signing is skipped

  // ── P22: Mule score configurable thresholds ───────────────────────────────
  MULE_THRESHOLD_PASS_THROUGH: z.coerce.number().min(0).max(1).default(0.9),
  MULE_THRESHOLD_ROUND_AMOUNT: z.coerce.number().min(0).max(1).default(0.3),
  MULE_THRESHOLD_NIGHT_RATIO: z.coerce.number().min(0).max(1).default(0.25),
  MULE_THRESHOLD_STRUCTURING_PCT: z.coerce.number().min(0).max(1).default(0.05),
  MULE_STRUCTURING_LIMIT: z.coerce.number().default(50000), // e.g. ₹50,000 PMLA threshold
  // ── Agent safety ─────────────────────────────────────────────────────────────
  // When true, the agentic NL-query pipeline falls back to free-form Text2Cypher
  // generation (LLM writes Cypher directly). Default false — the safe typed-tool
  // path is always used first; Text2Cypher is only the last-resort fallback.
  AGENT_FREE_CYPHER: stringbool().default(false),

  // ── Operations & Retention ──────────────────────────────────────────────────
  RETENTION_DRY_RUN: stringbool().default(true),
  AUDIT_RETENTION_DAYS: z.string().default('180'),

  // ── X1 Need-to-Know Engine ────────────────────────────────────────────────
  BLIND_HIT_INCLUDE_RESTRICTED: stringbool().default(false),
  CROSS_SCOPE_DAILY_BUDGET: z.string().optional().default('50').transform(v => parseInt(v, 10)).pipe(z.number().int().min(1).max(500)),
  ACCESS_VIEW_DEFAULT_HOURS: z.string().optional().default('72').transform(v => parseInt(v, 10)).pipe(z.number().int().min(1)),
  ACCESS_DOWNLOAD_DEFAULT_HOURS: z.string().optional().default('24').transform(v => parseInt(v, 10)).pipe(z.number().int().min(1)),
  SLA_URGENT_MINUTES: z.string().optional().default('10').transform(v => parseInt(v, 10)).pipe(z.number().int().min(1)),
  SLA_ROUTINE_MINUTES: z.string().optional().default('60').transform(v => parseInt(v, 10)).pipe(z.number().int().min(1)),
  EXCLUDE_REQUESTER_CHAIN: stringbool().default(true),
  AUTO_APPROVE_SAME_DISTRICT_VIEW: stringbool().default(true),

  // ── X2 DLP — Deterrence and Detection ────────────────────────────────────
  // Tripwires are gated by counsel approval — default false until confirmed.
  TRIPWIRES_ENABLED: stringbool().default(false),
  DLP_VIEWER_TOKEN_TTL_S: z.coerce.number().int().min(10).max(3600).default(60),
  // Per-role daily download budgets (files and MB)
  DLP_BUDGET_INSPECTOR_FILES_DAY: z.coerce.number().int().min(1).default(10),
  DLP_BUDGET_INSPECTOR_MB_DAY: z.coerce.number().int().min(1).default(500),
  DLP_BUDGET_SUPERVISOR_FILES_DAY: z.coerce.number().int().min(1).default(20),
  DLP_BUDGET_SUPERVISOR_MB_DAY: z.coerce.number().int().min(1).default(1024),
  DLP_BUDGET_FORENSIC_FILES_DAY: z.coerce.number().int().min(1).default(30),
  DLP_BUDGET_FORENSIC_MB_DAY: z.coerce.number().int().min(1).default(2048),
  // Comma-separated CIDR blocks allowed per classification (empty = allow all).
  // RESTRICTED evidence can only be accessed from these networks.
  ACCESS_ALLOWED_CIDRS: z.string().optional().default(''),
  // Require a registered WebAuthn device for RESTRICTED evidence access.
  RESTRICTED_REQUIRE_REGISTERED_DEVICE: stringbool().default(false),
  // HMAC secret for invisible watermark payload derivation.
  // Generate: openssl rand -hex 32
  WATERMARK_HMAC_SECRET: z.string().min(16).optional(),
  
  // ── X3 Insider Threat Program ────────────────────────────────────────────────
  // Secret pepper for hashing COI identifiers (must never change once set)
  COI_PEPPER: z.string().min(16).optional(),
  // Webhook signature secret for personnel events (HMAC-SHA256)
  JML_WEBHOOK_SECRET: z.string().min(16).optional(),
  // Number of days without login before an account is considered dormant
  DORMANT_DAYS_THRESHOLD: z.coerce.number().int().min(1).default(90),
}).superRefine((data, ctx) => {
  if (data.RECORDING_MAX_MB / data.RECORDING_PART_MB > 10_000) {
    ctx.addIssue({ code: 'custom', message: 'RECORDING_MAX_MB needs more than 10,000 parts; raise RECORDING_PART_MB', path: ['RECORDING_PART_MB'] });
  }
  if (data.DEPLOYMENT_PROFILE === 'private') {
    for (const [key, message] of privateProfileProblems(data)) ctx.addIssue({ code: 'custom', message, path: [key] });
  }
  // The database, the graph and the file store have clients of their own, which no request check can stop.
  if (data.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS === 'NONE') {
    for (const key of CASE_DATA_SERVICES) {
      const host = key === 'CLAMAV_HOST' ? data.CLAMAV_HOST : hostOf(data[key]);
      if (host === undefined || isInBoundary(host, data.IN_BOUNDARY_HOSTS)) continue;
      ctx.addIssue({
        code: 'custom',
        message: 'this service is given case data; if it runs inside your network, add its host to IN_BOUNDARY_HOSTS',
        path: [key],
      });
    }
  }

  if (data.INTERNAL_SERVICE_KEY_PREVIOUS === data.INTERNAL_SERVICE_KEY) {
    ctx.addIssue({ code: 'custom', message: 'must differ from INTERNAL_SERVICE_KEY; leave it empty when no change is open', path: ['INTERNAL_SERVICE_KEY_PREVIOUS'] });
  }

  const addresses = [data.BETTER_AUTH_URL, data.CLIENT_URL, ...data.CORS_ORIGINS.split(',').map((origin) => origin.trim())];
  if (data.AUTH_DEV_LOGIN && (data.NODE_ENV === 'production' || !addresses.every(isThisComputer))) {
    ctx.addIssue({
      code: 'custom',
      message: 'AUTH_DEV_LOGIN cannot be on in production, or where BETTER_AUTH_URL, CLIENT_URL or CORS_ORIGINS is not localhost',
      path: ['AUTH_DEV_LOGIN'],
    });
  }
  if (data.NODE_ENV === 'production') {
    if (!data.REQUIRE_MFA) {
      ctx.addIssue({ code: 'custom', message: 'REQUIRE_MFA cannot be off in production', path: ['REQUIRE_MFA'] });
    }
    if (data.SESSION_IDLE_MINUTES > 60) {
      ctx.addIssue({ code: 'custom', message: 'SESSION_IDLE_MINUTES cannot be over 60 in production', path: ['SESSION_IDLE_MINUTES'] });
    }
    if (data.SESSION_MAX_HOURS > 24) {
      ctx.addIssue({ code: 'custom', message: 'SESSION_MAX_HOURS cannot be over 24 in production', path: ['SESSION_MAX_HOURS'] });
    }
    if (data.ALLOW_UNSCANNED_FILES) {
      ctx.addIssue({ code: 'custom', message: 'ALLOW_UNSCANNED_FILES cannot be on in production', path: ['ALLOW_UNSCANNED_FILES'] });
    }
    if (data.CLAMAV_IS_STAND_IN) {
      ctx.addIssue({ code: 'custom', message: 'CLAMAV_IS_STAND_IN cannot be on in production', path: ['CLAMAV_IS_STAND_IN'] });
    }
    if (data.INNGEST_DEV) {
      ctx.addIssue({
        code: 'custom',
        message: 'INNGEST_DEV cannot be on in production: job requests would not be checked for a signature',
        path: ['INNGEST_DEV'],
      });
    }
    if (!data.INNGEST_EVENT_KEY || data.INNGEST_EVENT_KEY === 'local') {
      ctx.addIssue({
        code: 'custom',
        message: 'INNGEST_EVENT_KEY must be a real key in production',
        path: ['INNGEST_EVENT_KEY'],
      });
    }
    if (!data.INNGEST_SIGNING_KEY || data.INNGEST_SIGNING_KEY === 'local') {
      ctx.addIssue({
        code: 'custom',
        message: 'INNGEST_SIGNING_KEY must be a real key in production',
        path: ['INNGEST_SIGNING_KEY'],
      });
    }
    if (data.BETTER_AUTH_SECRETS?.some(({ value }) => value.startsWith(DEV_ONLY_PREFIX))) {
      ctx.addIssue({ code: 'custom', message: 'a local-development value is not allowed in production', path: ['BETTER_AUTH_SECRETS'] });
    }
    for (const key of DEV_ONLY_SECRET_KEYS) {
      const value = data[key];
      if (typeof value === 'string' && (value.startsWith(DEV_ONLY_PREFIX) || value === 'password')) {
        ctx.addIssue({
          code: 'custom',
          message: `${key} still has the local-development value from .env.example; generate a real secret for production`,
          path: [key],
        });
      }
    }
  }
});

const CASE_DATA_SERVICES = [
  'DATABASE_URL', 'NEO4J_URI', 'S3_ENDPOINT', 'CLAMAV_HOST', 'INNGEST_BASE_URL', 'LEDGER_SERVICE_URL',
  'NER_SERVICE_URL', 'FACE_RECOGNITION_SERVICE_URL', 'DOCUMENT_ANALYSIS_SERVICE_URL',
] as const;

/** `.env.example` pre-fills local-only secrets with this prefix; they are refused in production. */
export const DEV_ONLY_PREFIX = 'dev-only-';
const DEV_ONLY_SECRET_KEYS = [
  'BETTER_AUTH_SECRET', 'INTERNAL_SERVICE_KEY', 'GATEWAY_SECRET_TOKEN', 'NEO4J_PASSWORD', 'WATERMARK_HMAC_SECRET',
] as const;

export type Env = z.infer<typeof envSchema>;

/** Every variable name the server schema knows. */
export const ENV_KEYS: readonly string[] = Object.keys(envSchema.shape);

/**
 * A variable set to an empty (or whitespace-only) string or to the `REPLACE_ME` placeholder
 * counts as unset, so a copied `.env.example` with blank optional keys (`OIDC_ISSUER=`, ...) does
 * not fail `.url()` / `.email()` / `.min()` checks. Required keys left blank still fail as "required".
 */
export function normaliseRawEnv(raw: RawEnv): RawEnv {
  const out: RawEnv = {};
  for (const [key, value] of Object.entries(stripPlaceholders(raw))) {
    if (value === undefined || value.trim() === '') continue;
    out[key] = value;
  }
  return out;
}

export function parseEnv(raw: RawEnv) {
  return envSchema.safeParse(normaliseRawEnv(raw));
}

/** Settings that are words of the messages themselves. Hiding them would make a message unreadable. */
const PLAIN_WORDS = new Set(['true', 'false', 'production', 'private', 'NONE', 'none', 'http', 'pgvector', 'restricted', 'airgapped']);

type IssueLike = { path: PropertyKey[]; message: string };

/**
 * One line per problem, naming the variable. Values are never printed: a variable that is not
 * set is reported as "required, not set"; any other message is scrubbed of the raw values.
 */
export function formatEnvIssues(issues: readonly IssueLike[], raw: RawEnv = {}): string {
  const normalised = normaliseRawEnv(raw);
  const secrets = Object.values(normalised).filter((v): v is string => !!v && v.length >= 4 && !PLAIN_WORDS.has(v));
  const lines = issues.map((issue) => {
    const name = String(issue.path[0] ?? '(settings)');
    const notSet = /received undefined/.test(issue.message) || (Object.keys(raw).length > 0 && normalised[name] === undefined);
    let message = notSet ? 'required, not set (see .env.example)' : `invalid: ${issue.message}`;
    for (const s of secrets) message = message.split(s).join('[hidden]');
    return `  - ${name}: ${message}`;
  });
  return ['Invalid server settings (values are not shown):', ...lines].join('\n');
}
