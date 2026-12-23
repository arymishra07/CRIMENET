import { afterEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '@/next.config';
import { approvedTilesUrl, contentPolicy } from '@/lib/config/own-hosts';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('where the browser may connect', () => {
  it('takes a map file from this site or an approved host, and from nowhere else', () => {
    for (const own of ['/tiles/india.pmtiles', 'pmtiles:///tiles/india.pmtiles']) expect(approvedTilesUrl(own, undefined)).toBe(own);
    for (const address of ['https://tiles.vendor.example/a.pmtiles', 'pmtiles://https://tiles.vendor.example/a', '//tiles.vendor.example/a', 'pmtiles://http://10.0.0.7/a']) {
      expect(approvedTilesUrl(address, undefined)).toBeUndefined();
      expect(approvedTilesUrl(address, 'maps.agency.example')).toBeUndefined();
    }
    const inside = 'pmtiles://http://maps.agency.example:8080/a.pmtiles';
    expect(approvedTilesUrl(inside, 'x, Maps.agency.example')).toBe(inside);
  });

  it('gives the map the built-in address when the configured one is not approved', async () => {
    vi.stubEnv('NEXT_PUBLIC_MAP_TILES_URL', 'https://tiles.vendor.example/a.pmtiles');
    vi.stubEnv('NEXT_PUBLIC_IN_BOUNDARY_HOSTS', '');
    expect((await import('@/features/map/lib/map-config')).MAP_TILES_URL).toBe('/tiles/india.pmtiles');
  });

  it('names no other host in the page rule, except an approved map server', () => {
    expect(contentPolicy('https://tiles.vendor.example/a', undefined)).not.toMatch(/example|https?:|\*/);
    expect(contentPolicy('pmtiles://http://maps.agency.example:8080/a', 'maps.agency.example')).toContain('connect-src \'self\' data: blob: http://maps.agency.example:8080;');
  });

  it('is sent with every page', async () => {
    const rules = await (nextConfig as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> }).headers();
    expect(rules).toHaveLength(1);
    expect(rules[0]!.headers[0]!.key).toBe('Content-Security-Policy');
    expect(rules[0]!.headers[0]!.value).toContain("default-src 'self'");
  });
});

describe('the build of the web app', () => {
  it('checks the types, and leaves that out only where the image build is told to', async () => {
    expect(nextConfig.typescript).toEqual({ ignoreBuildErrors: false });
    vi.stubEnv('BUILD_WITHOUT_TYPE_CHECK', 'true');
    expect((await import('@/next.config')).default.typescript).toEqual({ ignoreBuildErrors: true });
  });
});
