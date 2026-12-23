import { describe, expect, it } from 'bun:test';
import type { Request, Response } from 'express';
import {
  addressLimiter,
  allowUser,
  isSessionUpkeep,
  rateLimitGlobal,
  rateLimitSensitive,
  sensitiveLimiter,
  userLimiter,
} from './perimeter.middleware.js';

function response() {
  const seen: { status?: number } = {};
  const res = {
    status(code: number) {
      seen.status = code;
      return res;
    },
    json: () => res,
  };
  return { res: res as unknown as Response, seen };
}

async function global(path: string, ip: string) {
  const { res, seen } = response();
  let passed = false;
  await rateLimitGlobal({ path, ip } as Request, res, () => {
    passed = true;
  });
  return { passed, status: seen.status };
}

describe('request limits', () => {
  it('refuses an address past its ceiling but never job callbacks or health checks', async () => {
    await addressLimiter.consume('10.0.0.1', addressLimiter.points);
    expect(await global('/api/cases', '10.0.0.1')).toEqual({ passed: false, status: 429 });
    for (const path of ['/api/inngest', '/api/health/ready', '/healthz', '/readyz']) {
      expect((await global(path, '10.0.0.1')).passed).toBe(true);
    }
    expect((await global('/api/cases', '10.0.0.2')).passed).toBe(true);
  });

  it('counts each officer separately', async () => {
    await userLimiter.consume('officer-a', userLimiter.points);
    const a = response();
    expect(await allowUser('officer-a', a.res)).toBe(false);
    expect(a.seen.status).toBe(429);
    expect(await allowUser('officer-b', response().res)).toBe(true);
  });

  it('holds model, face and export requests to a smaller allowance', async () => {
    await sensitiveLimiter.consume('officer-c', sensitiveLimiter.points);
    const { res, seen } = response();
    let passed = false;
    await rateLimitSensitive({ session: { user: { id: 'officer-c' } } } as unknown as Request, res, () => {
      passed = true;
    });
    expect(passed).toBe(false);
    expect(seen.status).toBe(429);
  });

  it('does not treat reading or ending a session as a sign-in attempt', () => {
    expect(isSessionUpkeep({ method: 'GET', path: '/get-session' })).toBe(true);
    expect(isSessionUpkeep({ method: 'POST', path: '/sign-out' })).toBe(true);
    expect(isSessionUpkeep({ method: 'POST', path: '/sign-in/social' })).toBe(false);
    expect(isSessionUpkeep({ method: 'POST', path: '/two-factor/verify-totp' })).toBe(false);
  });
});
