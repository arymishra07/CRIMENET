/** Who the accounts of the store and the database belong to, and how well recording works right now. */
import prisma from '../lib/db.js';
import { env } from '../env.js';
import type { Holder } from './attribution.js';
import type { Beat } from './collector/collector.js';
import type { RecordingState } from './direct-access.schemas.js';
import { SILENT_AFTER_MS } from './gaps.js';

export type Store = 'DATABASE' | 'FILES';

export interface AccountList {
  kindOf(store: Store, name: string): string | null;
  holderOf(store: Store, name: string | null): Holder;
  separate: Record<Store, boolean>;
}

let ownLogin: Promise<string> | null = null;
/** The account with which this server signed in to the database. */
function databaseLogin(): Promise<string> {
  ownLogin ??= prisma.$queryRaw<Array<{ name: string }>>`SELECT session_user::text AS name`.then((rows) => rows[0]!.name)
    .catch((error: unknown) => { ownLogin = null; throw error; });
  return ownLogin;
}

export async function accountList(): Promise<AccountList> {
  const [login, rows] = await Promise.all([databaseLogin(), prisma.directAccount.findMany({ select: { store: true, name: true, kind: true, endedAt: true } })]);
  const own: Record<Store, string> = { DATABASE: login, FILES: env.S3_ACCESS_KEY_ID };
  const kinds = new Map(rows.map((row) => [`${row.store}:${row.name}`, row.kind]));
  const kindOf = (store: Store, name: string) => kinds.get(`${store}:${name}`) ?? null;
  const separate = (store: Store) => rows.some((row) => row.store === store && row.kind === 'APPLICATION' && row.name === own[store] && !row.endedAt);
  return {
    kindOf,
    holderOf: (store, name) => {
      const kind = name === null ? null : kindOf(store, name);
      if (kind) return kind === 'PERSON' ? 'PERSONAL' : 'SHARED';
      return name === own[store] ? 'SHARED' : 'UNLISTED';
    },
    separate: { DATABASE: separate('DATABASE'), FILES: separate('FILES') },
  };
}

export async function lastBeat(): Promise<{ at: Date; beat: Beat } | null> {
  const row = await prisma.directRecord.findFirst({ where: { kind: 'HEARTBEAT' }, orderBy: { seq: 'desc' }, select: { at: true, detail: true } });
  return row ? { at: row.at, beat: row.detail as unknown as Beat } : null;
}

export async function recordingState(now = new Date()): Promise<RecordingState> {
  const [accounts, last, [watch], stored, checked, locked, notCheckable, oldest] = await Promise.all([
    accountList(), lastBeat(),
    prisma.$queryRaw<Array<{ missing: string[] }>>`SELECT missing_direct_watch() AS missing`,
    prisma.evidenceFile.count({ where: { isTripwire: false } }),
    prisma.storedFileCheck.count({ where: { result: { not: 'ERROR' } } }),
    prisma.evidenceFile.count({ where: { changedOutsideAt: { not: null } } }),
    prisma.storedFileCheck.count({ where: { result: 'ERROR' } }),
    prisma.storedFileCheck.findFirst({ orderBy: { checkedAt: 'asc' }, select: { checkedAt: true } }),
  ]);
  const running = last !== null && now.getTime() - last.at.getTime() <= SILENT_AFTER_MS;
  const state = last?.beat.state;
  const source = (name: 'FILES' | 'DATABASE_LOG' | 'DATABASE_ROWS') => !state ? 'NOT_SET_UP' as const : running || state[name] === 'NOT_SET_UP' ? state[name] : 'SILENT' as const;
  return {
    recorder: !last ? 'NOT_SET_UP' : running ? 'RUNNING' : 'STOPPED',
    lastSignAt: last?.at.toISOString() ?? null,
    sources: { FILES: source('FILES'), DATABASE_LOG: source('DATABASE_LOG'), DATABASE_ROWS: source('DATABASE_ROWS') },
    accounts: { database: accounts.separate.DATABASE ? 'SEPARATE' : 'SHARED', files: accounts.separate.FILES ? 'SEPARATE' : 'SHARED' },
    switchedOff: watch?.missing ?? [],
    forwarding: last?.beat.forward ?? 'OFF',
    files: { stored, checked, oldestCheckAt: oldest?.checkedAt.toISOString() ?? null, locked, notCheckable },
  };
}

/** One line for the health view. It names no account and no address. */
export async function directAccessNote(): Promise<string> {
  const { accounts, recorder, sources } = await recordingState();
  const shared = (['database', 'files'] as const).filter((store) => accounts[store] === 'SHARED');
  if (shared.length > 0) {
    const where = shared.length === 2 ? '' : ` (${shared[0] === 'files' ? 'file store' : 'database'})`;
    return `one shared account${where}: a direct change could not be traced to a person`;
  }
  if (recorder !== 'RUNNING') return `not recorded: the recorder is ${recorder === 'STOPPED' ? 'not running' : 'not set up'}`;
  const silent = Object.entries(sources).filter(([, state]) => state !== 'LIVE').map(([name]) => name.toLowerCase());
  return silent.length > 0 ? `not fully recorded: no records from ${silent.join(', ')}` : 'recorded with separate accounts';
}
