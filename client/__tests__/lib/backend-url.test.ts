import { describe, it, expect } from 'vitest';
import { resolveBackendUrl, DEFAULT_BACKEND_URL } from '@/lib/config/backend-url';

describe('resolveBackendUrl', () => {
  it('falls back to the local default when unset or blank', () => {
    expect(resolveBackendUrl(undefined)).toBe(DEFAULT_BACKEND_URL);
    expect(resolveBackendUrl('')).toBe(DEFAULT_BACKEND_URL);
    expect(resolveBackendUrl('   ')).toBe(DEFAULT_BACKEND_URL);
  });

  it('accepts http(s) URLs and strips trailing slashes', () => {
    expect(resolveBackendUrl('http://server:4000')).toBe('http://server:4000');
    expect(resolveBackendUrl('https://api.example.org/')).toBe('https://api.example.org');
  });

  it('rejects values that are not absolute http(s) URLs', () => {
    expect(() => resolveBackendUrl('localhost:4000')).toThrow(/BACKEND_URL/);
    expect(() => resolveBackendUrl('not a url')).toThrow(/BACKEND_URL/);
    expect(() => resolveBackendUrl('ftp://host')).toThrow(/http or https/);
  });
});
