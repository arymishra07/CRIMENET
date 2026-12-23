/** Which sign-in settings the server refuses to start with. */
import { describe, expect, it } from 'bun:test';
import { parseEnv } from '../src/config/env-schema.js';

const LOCAL: Record<string, string> = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'http://localhost:3000',
  CLIENT_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:3000',
  INTERNAL_SERVICE_KEY: 'k'.repeat(32),
  GATEWAY_SECRET_TOKEN: 't'.repeat(16),
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY_ID: 'a',
  S3_SECRET_ACCESS_KEY: 's',
  INNGEST_EVENT_KEY: 'real-event-key',
  INNGEST_SIGNING_KEY: 'real-signing-key',
};
const PRODUCTION = { ...LOCAL, NODE_ENV: 'production', BETTER_AUTH_URL: 'https://crimenet.example.test', CLIENT_URL: 'https://crimenet.example.test', NEO4J_PASSWORD: 'n'.repeat(16) };

const refused = (settings: Record<string, string>) => {
  const result = parseEnv(settings);
  return result.success ? [] : result.error.issues.map((issue) => String(issue.path[0]));
};

describe('second factor setting', () => {
  it('is on unless it is turned off', () => {
    const result = parseEnv(LOCAL);
    expect(result.success && result.data.REQUIRE_MFA).toBeTrue();
  });

  it('may be off for local work and may not be off in production', () => {
    expect(refused({ ...LOCAL, REQUIRE_MFA: 'false' })).toEqual([]);
    expect(refused({ ...PRODUCTION, REQUIRE_MFA: 'false' })).toEqual(['REQUIRE_MFA']);
    expect(refused(PRODUCTION)).toEqual([]);
  });
});

describe('session limits', () => {
  it('refuses a limit of nothing, which would sign everyone out', () => {
    expect(refused({ ...LOCAL, SESSION_IDLE_MINUTES: '0' })).toEqual(['SESSION_IDLE_MINUTES']);
    expect(refused({ ...LOCAL, SESSION_MAX_HOURS: '-1' })).toEqual(['SESSION_MAX_HOURS']);
  });

  it('refuses limits in production that are long enough to mean no limit', () => {
    expect(refused({ ...PRODUCTION, SESSION_IDLE_MINUTES: '61' })).toEqual(['SESSION_IDLE_MINUTES']);
    expect(refused({ ...PRODUCTION, SESSION_MAX_HOURS: '25' })).toEqual(['SESSION_MAX_HOURS']);
    expect(refused({ ...PRODUCTION, SESSION_IDLE_MINUTES: '60', SESSION_MAX_HOURS: '24' })).toEqual([]);
  });
});

describe('sample accounts', () => {
  it('are allowed only where every address is this computer', () => {
    const on = { ...LOCAL, AUTH_DEV_LOGIN: 'true' };
    expect(refused(on)).toEqual([]);
    expect(refused({ ...on, BETTER_AUTH_URL: 'http://127.0.0.1:4100', CLIENT_URL: 'http://[::1]:3100' })).toEqual([]);
    expect(refused({ ...on, BETTER_AUTH_URL: 'https://demo.example.test' })).toEqual(['AUTH_DEV_LOGIN']);
    expect(refused({ ...on, CLIENT_URL: 'http://192.168.1.20:3000' })).toEqual(['AUTH_DEV_LOGIN']);
    expect(refused({ ...on, CORS_ORIGINS: 'http://localhost:3000, https://demo.example.test' })).toEqual(['AUTH_DEV_LOGIN']);
    expect(refused({ ...on, CORS_ORIGINS: '*' })).toEqual(['AUTH_DEV_LOGIN']);
  });
});
