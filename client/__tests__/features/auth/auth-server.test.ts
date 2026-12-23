import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSession } from '@/features/auth/lib/auth-server';

vi.mock('next/headers', () => ({ headers: async () => new Headers({ cookie: 'crimenet.session_token=abc' }) }));

describe('getSession (server side)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  // Inside a container the public address is not reachable: server components must call the API.
  it('asks the API directly, not the public address of this website', async () => {
    vi.stubEnv('BACKEND_URL', 'http://server:4000');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3100');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ user: { id: 'u1' } })));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getSession()).toEqual({ user: { id: 'u1' } });
    expect(fetchMock.mock.calls[0]![0]).toBe('http://server:4000/api/auth/get-session');
    expect(fetchMock.mock.calls[0]![1].headers).toEqual({ cookie: 'crimenet.session_token=abc' });
  });
});
