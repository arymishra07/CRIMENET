import { describe, it, expect, afterEach } from 'vitest';
import {
  collectClientEnvErrors,
  readPublicEnv,
  readServerEnv,
  validateClientEnv,
  isTruthy,
  DEFAULT_APP_URL,
} from '@/lib/config/env';

const SECRET = 'value-that-must-not-be-printed-123';

describe('client settings', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  it('accepts an empty environment (all client variables have defaults)', () => {
    expect(collectClientEnvErrors({})).toEqual([]);
  });

  it('names every invalid variable and never echoes a value', () => {
    const errors = collectClientEnvErrors({
      BACKEND_URL: `ftp://${SECRET}`,
      NEXT_PUBLIC_APP_URL: SECRET,
      NEXT_PUBLIC_MAP_STYLE: SECRET,
      NEXT_PUBLIC_SANDBOX_MODE: SECRET,
      NEXT_PUBLIC_MAP_INITIAL_VIEW: `{${SECRET}`,
    });
    const text = errors.join('\n');
    for (const k of ['BACKEND_URL', 'NEXT_PUBLIC_APP_URL', 'NEXT_PUBLIC_MAP_STYLE', 'NEXT_PUBLIC_SANDBOX_MODE', 'NEXT_PUBLIC_MAP_INITIAL_VIEW']) {
      expect(text).toContain(k);
    }
    expect(text).not.toContain(SECRET);
  });

  it('validateClientEnv throws on a bad value and passes on good ones', () => {
    process.env.NEXT_PUBLIC_MAP_STYLE = 'neon';
    expect(() => validateClientEnv()).toThrow(/NEXT_PUBLIC_MAP_STYLE/);
    process.env.NEXT_PUBLIC_MAP_STYLE = 'light';
    expect(() => validateClientEnv()).not.toThrow();
  });

  it('readers apply defaults and treat blank as unset', () => {
    process.env.NEXT_PUBLIC_APP_URL = '  ';
    process.env.BETTER_AUTH_COOKIE_PREFIX = '';
    delete process.env.BACKEND_URL;
    expect(readPublicEnv().appUrl).toBe(DEFAULT_APP_URL);
    expect(readServerEnv()).toEqual({ backendUrl: 'http://localhost:4000', cookiePrefix: 'crimenet' });
  });

  it('isTruthy understands true/1/yes in any case', () => {
    expect(isTruthy('TRUE')).toBe(true);
    expect(isTruthy('yes')).toBe(true);
    expect(isTruthy('false')).toBe(false);
    expect(isTruthy(undefined)).toBe(false);
  });
});
