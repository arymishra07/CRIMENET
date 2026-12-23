/**
 * The tables of the second reader in memory, and a local stand-in for the provider (NOT the real model).
 * Transactions run side by side, as in a database: only the advisory lock keeps two of them apart.
 */
import { mock } from 'bun:test';
import { standInAnswer, type StandInAnswer, type StandInRequest } from '../../scripts/second-reader/stand-in.js';
import { workingCopies } from './working-copies.js';

type Row = Record<string, any>;
const OPS: Record<string, (value: any, wanted: any) => boolean> = { gt: (a, b) => a > b, gte: (a, b) => a >= b, lt: (a, b) => a < b, in: (a, b) => b.includes(a), not: (a, b) => a !== b };
const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, value]) => {
  if (key === 'OR') return value.some((one: Row) => matches(row, one));
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) return Object.entries(value).every(([op, wanted]) => OPS[op]!(row[key], wanted));
  return (row[key] ?? null) === (value ?? null);
});
const tick = () => new Promise((resolve) => setImmediate(resolve));

export const OFFICER = { id: 'officer-1', role: 'INSPECTOR', policeStationId: 'ps-1' };

export function secondReaderTables() {
  const store: Record<string, Row[]> = {
    case: [], personCase: [], evidenceFile: [], evidencePage: [], secondReading: [], secondReaderApproval: [], user: [{ id: OFFICER.id, name: 'First Officer', email: 'first.officer@example.test', role: 'ADMIN', banned: false }],
    caseAssignment: [], breakGlassGrant: [], caseNarrativeEmbedding: [],
  };
  const table = (name: string) => {
    const found = (where?: Row, orderBy: Row = {}) => {
      const [by] = Object.keys(orderBy);
      const rows = store[name]!.filter((row) => matches(row, where));
      return by ? [...rows].sort((a, b) => (a[by] < b[by] ? -1 : 1) * (orderBy[by] === 'desc' ? -1 : 1)) : rows;
    };
    const one = async ({ where, orderBy }: Row = {}) => (await tick(), found(where, orderBy)[0] ?? null);
    return {
      findUnique: one, findUniqueOrThrow: one, findFirst: one,
      findMany: async ({ where, orderBy }: Row = {}) => (await tick(), found(where, orderBy)),
      count: async ({ where }: Row = {}) => (await tick(), found(where).length),
      aggregate: async ({ where, _sum }: Row) => {
        await tick();
        const rows = found(where);
        const add = (key: string) => rows.reduce((sum, row) => sum + row[key], key === 'costNanoUsd' ? 0n : 0);
        return { _count: rows.length, _sum: Object.fromEntries(Object.keys(_sum).map((key) => [key, rows.length ? add(key) : null])) };
      },
      create: async ({ data }: Row) => {
        await tick();
        const row = { id: `${name}-${store[name]!.length + 1}`, ...(name === 'secondReading' ? { state: 'RUNNING', startedAt: new Date(), dropped: 0, costEstimated: true, result: null, error: null, answeredBy: null } : { withdrawnAt: null, recordedAt: new Date() }), ...data };
        store[name]!.push(row);
        return row;
      },
      update: async ({ where, data }: Row) => {
        await tick();
        const [row] = found(where);
        if (!row) throw new Error('No record was found');
        return Object.assign(row, Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)));
      },
      updateMany: async ({ where, data }: Row) => {
        await tick();
        const rows = found(where);
        for (const row of rows) Object.assign(row, data);
        return { count: rows.length };
      },
    };
  };
  const db: Row = Object.fromEntries(Object.keys(store).map((name) => [name, table(name)]));
  let last: Promise<unknown> = Promise.resolve();
  db.$transaction = async (work: (tx: Row) => Promise<unknown>) => {
    let release = () => {};
    const $executeRaw = async (sql: TemplateStringsArray) => {
      if (!sql.join('').includes('pg_advisory_xact_lock')) throw new Error(`Not expected: ${sql.join('?')}`);
      const before = last;
      last = new Promise<void>((done) => (release = done));
      await before;
    };
    try {
      return await work({ ...db, $executeRaw });
    } finally {
      release();
    }
  };
  return { store, db };
}

/** The settings with which something is sent. Each test takes one away. */
export const ALL_ON = {
  CLAUDE_FEATURES: 'fir-fields,bill-fields', ANTHROPIC_API_KEY: 'stand-in-key-not-a-real-one', CLAUDE_MODEL: 'claude-opus-5-6', CLAUDE_SEND_PICTURES: true, CLAUDE_MONTHLY_LIMIT_USD: '5.00',
  EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS: 'ROUTINE', EGRESS_MODE: 'open', EGRESS_ALLOWLIST: '', IN_BOUNDARY_HOSTS: '', ALLOW_UNSCANNED_FILES: false, NODE_ENV: 'test', LOG_LEVEL: 'info',
  SESSION_MAX_HOURS: 12, SESSION_IDLE_MINUTES: 30, SECOND_FACTOR_MAX_DAYS: 180, REQUIRE_MFA: true, AUTH_DEV_LOGIN: false, ADMIN_CASE_ACCESS: false,
  DOCUMENT_ANALYSIS_SERVICE_URL: 'http://localhost:9001', NER_SERVICE_URL: 'http://localhost:9002', INTERNAL_SERVICE_KEY: 'test-key',
};

export const A_CASE = { id: 'case-1', classification: 'ROUTINE', policeStationId: 'ps-1' };
export const A_FILE = {
  id: 'file-1', caseId: 'case-1', sha256Hash: 'a'.repeat(64), storageKey: 'evidence/one.pdf', detectedMimeType: 'application/pdf', pageCount: 1, sizeBytes: 100, isTripwire: false,
  scanStatus: 'CLEAN', processingStatus: 'COMPLETED', processingError: null, sourceType: null,
  // An officer has said that it is no FIR. Without that word nothing is asked about it.
  firStanding: 'SAID_NOT_FIR',
};
export const AN_APPROVAL = {
  id: 'approval-1', provider: 'Anthropic', region: 'us', approvedBy: 'Invented Commissioner', reference: 'TEST/1', approvedOn: new Date('2026-12-01'), recordedAt: new Date('2026-12-02'), recordedById: OFFICER.id,
  withdrawnAt: null,
};

export interface Sent { url: string; headers: Headers; body: string; request: StandInRequest }

/** Takes the place of the network. `claude` is the stand-in; the two local services answer as they would. */
export function standInNetwork() {
  const net = {
    /** What reached the stand-in for the provider. */
    sent: [] as Sent[],
    /** Requests to anywhere else that is not one of our own services. */
    elsewhere: [] as string[],
    cutOuts: [] as unknown[],
    answer: (() => ({ value: {} })) as (request: StandInRequest) => StandInAnswer | Response | Promise<Response>,
    names: ((text: string) => (text.includes('Ramesh Kumar Verma') ? [{ text: 'Ramesh Kumar Verma', label: 'person', source: 'model' }] : [])) as (text: string) => Array<{ text: string; label: string; source: string }>,
  };
  globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const { host, pathname } = new URL(String(url));
    const body = String(init.body ?? '');
    if (host === 'api.anthropic.com') {
      const request = JSON.parse(body) as StandInRequest;
      net.sent.push({ url: String(url), headers: new Headers(init.headers), body, request });
      const made = await net.answer(request);
      return made instanceof Response ? made : standInAnswer(made);
    }
    if (pathname === '/cut-out') {
      net.cutOuts.push(JSON.parse(body));
      return new Response(new Uint8Array(PNG));
    }
    if (pathname === '/extract') {
      const { text } = JSON.parse(body) as { text: string };
      const entities = net.names(text).flatMap(({ text: name, ...rest }) => {
        const start = text.indexOf(name);
        return start < 0 ? [] : [{ start, end: start + name.length, text: name, ...rest }];
      });
      return Response.json({ entities, relations: [] });
    }
    net.elsewhere.push(String(url));
    throw new Error(`Not expected: ${host}`);
  }) as unknown as typeof fetch;
  return net;
}

/** The first bytes of a PNG of 280 by 56 points: ten squares by two. */
export const PNG = (() => {
  const head = Buffer.alloc(33);
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  head.writeUInt32BE(280, 16);
  head.writeUInt32BE(56, 20);
  return head;
})();

/** One page of a bill, one string for a line and an array for its columns. */
export function pageOf(lines: Array<string | string[]>, page = 1) {
  const words = lines.flatMap((line, row) => {
    let x = 40;
    return [line].flat().flatMap((cell, column) => {
      if (column) x += 40;
      return cell.split(' ').map((text) => {
        const word = { text, x0: x, top: 40 + row * 20, x1: x + text.length * 5, bottom: 50 + row * 20 };
        x = word.x1 + 3;
        return word;
      });
    });
  });
  return { evidenceFileId: A_FILE.id, page, width: 595, height: 842, rotation: 0, words, textCheck: null };
}

/** Settings, database, audit log, sign-in and log of the server, all in memory. Call it before importing any of them. */
export function secondReaderWorld() {
  const { store, db } = secondReaderTables();
  const env: Record<string, unknown> = {};
  const audited: Array<Record<string, any>> = [];
  const logged: unknown[] = [];
  const world = { store, db, env, audited, logged, auditFails: false, session: null as unknown };
  const note = (...line: unknown[]) => void logged.push(line);
  const record = async (event: Record<string, any>) => {
    if (world.auditFails) throw new Error('the audit log did not answer');
    audited.push(event);
  };
  mock.module('../../src/env.js', () => ({ env }));
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/evidence/copies/working-copy.js', () => workingCopies());
  mock.module('../../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => world.session } } }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
  mock.module('../../src/utils/logger.js', () => ({ logger: { info: note, warn: note, error: note, debug: note }, plainError: (error: unknown) => error }));
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) console[level] = note;
  return Object.assign(world, {
    /** One routine case with one bill, an approval on record, and every setting on. */
    reset() {
      for (const [name, rows] of Object.entries(store)) if (name !== 'user') rows.length = 0;
      Object.assign(store.user![0]!, { role: 'ADMIN', banned: false });
      store.case!.push({ ...A_CASE });
      store.evidenceFile!.push({ ...A_FILE });
      store.secondReaderApproval!.push({ ...AN_APPROVAL });
      store.caseAssignment!.push({ caseId: 'case-1', userId: OFFICER.id, role: 'LEAD' });
      for (const key of Object.keys(env)) delete env[key];
      Object.assign(env, ALL_ON);
      audited.length = logged.length = 0;
      world.auditFails = false;
    },
  });
}
