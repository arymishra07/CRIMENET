/**
 * The real sign-in configuration (plugins, session rules, hooks) on tables kept in memory.
 * Mock `lib/db.js` with `memoryDb(store)` and the audit service before calling `memoryAuth`.
 * Its browser does the browser check by itself, as the sign-in page does; `send` leaves it out.
 */
import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { devLogin } from '../../src/auth/dev-login.plugin.js';
import { CHECK_HEADER, solve } from '../../scripts/browser-check.js';

type Row = Record<string, any>;
export type Store = Record<string, Row[]>;

export const emptyStore = (): Store => ({ user: [], session: [], account: [], verification: [], twoFactor: [], passkey: [], invitedUser: [], securityAlert: [], policeStation: [], usedBrowserCheck: [], signInCount: [], emergencyBlock: [] });

const matches = (row: Row, where: Row = {}) => Object.entries(where).every(([key, value]) => {
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    if ('not' in value) return row[key] !== value.not;
    if ('gt' in value) return row[key] > value.gt;
    if ('lt' in value) return row[key] < value.lt;
    if ('in' in value) return value.in.includes(row[key]);
  }
  return row[key] === value;
});

/** Only the calls the account code makes. Rows are handed out as copies, like a real database does. */
export function memoryDb(store: Store) {
  const find = (name: string, { where, orderBy = {}, take }: Row = {}) => {
    const rows = store[name]!.filter((row) => matches(row, where));
    for (const [key, order] of Object.entries(orderBy)) rows.sort((a, b) => (Number(a[key]) - Number(b[key])) * (order === 'desc' ? -1 : 1));
    return rows.slice(0, take).map((row) => ({ ...row }));
  };
  const findOne = (name: string) => async (query: Row) => find(name, query)[0] ?? null;
  const table = (name: string) => ({
    findUnique: findOne(name),
    findFirst: findOne(name),
    count: async (query?: Row) => find(name, query).length,
    findMany: async (query?: Row) => find(name, query),
    create: async ({ data }: Row) => void store[name]!.push(data),
    /** For one row with a unique `id`: as `skipDuplicates` does, it counts 0 when the row is there. */
    createMany: async ({ data: [row] }: { data: Row[] }) => {
      if (store[name]!.some((known) => known['id'] === row!['id'])) return { count: 0 };
      store[name]!.push(row!);
      return { count: 1 };
    },
    upsert: async ({ where, create, update }: Row) => {
      const known = store[name]!.find((row) => matches(row, where));
      if (!known) store[name]!.push({ ...create });
      else for (const [key, value] of Object.entries<any>(update)) known[key] = value?.increment ? known[key] + value.increment : value;
      return { ...(known ?? create) };
    },
    update: async ({ where, data }: Row) => Object.assign(store[name]!.find((row) => matches(row, where))!, data),
    updateMany: async ({ where, data }: Row) => {
      const rows = store[name]!.filter((row) => matches(row, where));
      for (const row of rows) Object.assign(row, data);
      return { count: rows.length };
    },
    delete: async ({ where }: Row) => void (store[name] = store[name]!.filter((row) => !matches(row, where))),
    deleteMany: async ({ where }: Row) => {
      const before = store[name]!.length;
      store[name] = store[name]!.filter((row) => !matches(row, where));
      return { count: before - store[name]!.length };
    },
  });
  const db: Row = Object.fromEntries(Object.keys(store).map((name) => [name, table(name)]));
  // One after the other, and undone when one fails, as rows locked by a real database would be.
  let last: Promise<unknown> = Promise.resolve();
  const transaction = async (work: (tx: Row) => Promise<unknown>) => {
    const before = structuredClone(store);
    try {
      return await work(db);
    } catch (error) {
      for (const name of Object.keys(store)) store[name] = before[name]!;
      throw error;
    }
  };
  db['$transaction'] = (work: any) => {
    if (typeof work !== 'function') return Promise.all(work);
    const result = last.then(() => transaction(work));
    last = result.catch(() => {});
    return result;
  };
  return db;
}

export function addOfficer(store: Store, id: string, email: string, role = 'INSPECTOR'): void {
  const now = new Date();
  store['user']!.push({ id, email, name: id, emailVerified: true, role, policeStationId: null, banned: false, twoFactorEnabled: false, createdAt: now, updatedAt: now });
  store['invitedUser']!.push({ id: `invite-${id}`, email, role, policeStationId: null, status: 'ACTIVE', expiresAt: new Date(Date.now() + 86_400_000) });
}

const BASE = 'http://localhost:3000';

/** The ways in that ask for a solved task, and what the page asks it for. */
const PURPOSE: Record<string, string> = {
  '/sign-in/social': 'sign-in', '/dev/sign-in': 'sample-sign-in', '/two-factor/verify-totp': 'code', '/second-factor/replace/confirm': 'code',
  '/two-factor/verify-backup-code': 'backup-code',
};

export async function memoryAuth(store: Store, options: Pick<BetterAuthOptions, 'secret' | 'secrets' | 'rateLimit'> = {}) {
  const { auth: real } = await import('../../src/lib/auth.js');
  const auth = betterAuth({
    ...real.options,
    baseURL: BASE,
    trustedOrigins: [BASE],
    database: memoryAdapter(store),
    plugins: [...real.options.plugins, devLogin()],
    // The library's own limiter counts across tests; the lock under test is ours.
    rateLimit: { enabled: false },
    ...options,
  });

  /** One browser: it keeps the cookies it is given. */
  const browser = (address = '192.0.2.10') => {
    const jar = new Map<string, string>();
    const send = async (method: string, path: string, body?: unknown, more: Record<string, string> = {}) => {
      const headers: Record<string, string> = {
        origin: BASE, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), 'x-crimenet-client-address': address, ...more,
      };
      if (body !== undefined) headers['content-type'] = 'application/json';
      const response = await auth.handler(new Request(`${BASE}/api/auth${path}`, { method, headers, body: body === undefined ? null : JSON.stringify(body) }));
      for (const line of response.headers.getSetCookie()) {
        const [name, value] = line.split(';')[0]!.split(/=(.*)/s) as [string, string];
        if (value === '' || /max-age=0/i.test(line)) jar.delete(name);
        else jar.set(name, value);
      }
      const text = await response.text();
      return { status: response.status, headers: response.headers, location: response.headers.get('location'), body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
    };
    const ask = (purpose: string) => send('POST', '/browser-check', { purpose });
    const task = async (purpose: string) => (await ask(purpose)).body;
    const post = async (path: string, body: unknown = {}) => {
      if (!PURPOSE[path]) return send('POST', path, body);
      const made = await ask(PURPOSE[path]);
      // No task, for example while the account has to wait: that is the answer the page shows.
      return made.status === 200 ? send('POST', path, body, { [CHECK_HEADER]: solve(made.body) }) : made;
    };
    return {
      send,
      task,
      get: (path: string) => send('GET', path),
      post,
      signIn: (role: string) => post('/dev/sign-in', { role }),
      headers: () => new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }),
    };
  };
  return { auth, browser };
}

/** What an authenticator app would show for this set-up link. */
export async function codeFor(totpUri: string): Promise<string> {
  const secret = new URL(totpUri).searchParams.get('secret')!;
  return createOTP(new TextDecoder().decode(base32.decode(secret))).totp();
}
