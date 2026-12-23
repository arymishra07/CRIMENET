import { describe, it, expect } from 'bun:test';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { devLogin } from '../src/auth/dev-login.plugin.js';
import { DEV_ROLES, devEmail } from '../src/auth/dev-accounts.js';
import { Role } from '../src/auth/policy/index.js';
import { env } from '../src/env.js';
import { sessionEnd } from '../src/auth/session-rules.js';
import { parseEnv } from '../src/config/env-schema.js';

const LOCAL: Record<string, string> = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'http://localhost:3000',
  INTERNAL_SERVICE_KEY: 'k'.repeat(32),
  GATEWAY_SECRET_TOKEN: 't'.repeat(16),
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY_ID: 'a',
  S3_SECRET_ACCESS_KEY: 's',
  INNGEST_EVENT_KEY: 'real-event-key',
  INNGEST_SIGNING_KEY: 'real-signing-key',
};

describe('AUTH_DEV_LOGIN setting', () => {
  it('is on in the local example file, or a new install would have no way to sign in', async () => {
    const example = await Bun.file(new URL('../../.env.example', import.meta.url)).text();
    expect(example.split(/\r?\n/)).toContain('AUTH_DEV_LOGIN=true');
  });

  it('is off unless asked for', () => {
    const result = parseEnv(LOCAL);
    expect(result.success && result.data.AUTH_DEV_LOGIN).toBeFalse();
  });

  it('stops the server from starting in production', () => {
    const result = parseEnv({ ...LOCAL, NODE_ENV: 'production', AUTH_DEV_LOGIN: 'true' });
    expect(result.success).toBeFalse();
    if (!result.success) expect(result.error.issues.map((i) => i.path[0])).toContain('AUTH_DEV_LOGIN');
  });
});

describe('dev sign-in endpoints', () => {
  const user = { id: 'u1', email: devEmail('INSPECTOR'), name: 'Sample inspector', emailVerified: true, createdAt: new Date(), updatedAt: new Date() };
  const auth = betterAuth({
    baseURL: 'http://localhost:3000',
    secret: 'x'.repeat(32),
    database: memoryAdapter({ user: [user], session: [], account: [], verification: [] }),
    plugins: [devLogin()],
  });
  const signIn = (role: string) =>
    auth.handler(
      new Request('http://localhost:3000/api/auth/dev/sign-in', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ role }),
      }),
    );

  it('gives a seeded role a session that the server accepts', async () => {
    const response = await signIn('INSPECTOR');
    expect(response.status).toBe(200);
    const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe(devEmail('INSPECTOR'));
  });

  it('has one account for every designation, and none of them works where sample accounts are off', () => {
    expect([...DEV_ROLES].sort()).toEqual(Object.values(Role).sort());
    const saved = env.AUTH_DEV_LOGIN;
    env.AUTH_DEV_LOGIN = false;
    const now = new Date();
    const ends = DEV_ROLES.map((role) => sessionEnd({ createdAt: now, updatedAt: now }, { email: devEmail(role) })?.error);
    env.AUTH_DEV_LOGIN = saved;
    expect(new Set(ends)).toEqual(new Set(['SAMPLE_ACCOUNT_OFF']));
  });

  it('refuses a role that is not seeded and a role that does not exist', async () => {
    expect((await signIn('ADMIN')).status).toBe(404);
    expect((await signIn('ROOT')).status).toBe(400);
  });
});
