import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FreshCodeDialog } from '@/features/auth/components/fresh-code-dialog';
import { downloadWithCode } from '@/features/auth/api/second-factor';
import { ActivityReporter } from '@/components/app-shell/activity-reporter';
import { request } from '@/features/review/api/candidate';
import { apiClient } from '@/lib/api/client';
import { FRESH_CODE_EVENT } from '@/lib/api/step-up';

const asked = vi.fn();
const place = { pathname: '/cases/c1', search: '?tab=files', href: '/cases/c1', assign: vi.fn() };
const refused = (error: string) => Response.json({ error, message: 'Confirm it is you.' }, { status: 403 });

beforeEach(() => {
  asked.mockReset();
  place.href = '/cases/c1';
  place.assign.mockReset();
  vi.stubGlobal('location', place);
  window.addEventListener(FRESH_CODE_EVENT, asked);
});
afterEach(() => {
  window.removeEventListener(FRESH_CODE_EVENT, asked);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** openapi-fetch takes `fetch` when the client is made, so it is handed in with the call. */
const send = (answer: Response) => apiClient.GET('/api/cases', { baseUrl: 'http://localhost', fetch: async () => answer });

describe('a refusal that a code would lift', () => {
  it('opens the code window instead of the page for people without access', async () => {
    const { error } = await send(refused('STEP_UP_REQUIRED'));
    expect(asked).toHaveBeenCalledTimes(1);
    expect(place.href).toBe('/cases/c1');
    expect(error.message).toBe('Confirm it is you.');
  });

  it('sends a sign-in that still owes its code to the code page, and back afterwards', async () => {
    await send(refused('MFA_REQUIRED'));
    expect(place.href).toBe(`/mfa?callbackUrl=${encodeURIComponent('/cases/c1?tab=files')}`);
    expect(asked).not.toHaveBeenCalled();
  });

  it('still sends every other refusal to the page for people without access', async () => {
    await send(refused('FORBIDDEN'));
    expect(place.href).toBe('/forbidden');
  });

  it('works for a caller that does not use the API client', async () => {
    vi.stubGlobal('fetch', async () => refused('STEP_UP_REQUIRED'));
    await expect(request('/api/entity-resolution/merges/m1/undo', { method: 'POST' })).rejects.toThrow('Confirm it is you.');
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

describe('a download that needs a code', () => {
  const click = (status: unknown) => {
    vi.stubGlobal('fetch', async () => (status ? Response.json(status) : Promise.reject(new Error('offline'))));
    return downloadWithCode({ preventDefault: vi.fn(), currentTarget: { href: '/api/cases/c1/export/e1/download' } } as never);
  };

  it('starts when the code is recent or none is asked for', async () => {
    await click({ required: true, enrolled: true, verified: true, fresh: true });
    await click({ required: false, enrolled: false, verified: false, fresh: false });
    expect(place.assign).toHaveBeenCalledTimes(2);
    expect(asked).not.toHaveBeenCalled();
  });

  it('asks first when it is not, rather than opening a page of raw text', async () => {
    await click({ required: true, enrolled: true, verified: true, fresh: false });
    expect(place.assign).not.toHaveBeenCalled();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('leaves the decision to the server when the check itself fails', async () => {
    await click(null);
    expect(place.assign).toHaveBeenCalledTimes(1);
  });
});

describe('the code window', () => {
  it('opens on request and closes once the code is accepted', async () => {
    vi.stubGlobal('fetch', async (url: string) => Response.json(url.endsWith('/browser-check') ? { task: 'made-up-task', bits: 1, parts: 1 } : { token: 't' }));
    render(<FreshCodeDialog />);
    expect(screen.queryByLabelText(/6-digit code/)).toBeNull();
    fireEvent(window, new Event(FRESH_CODE_EVENT));
    fireEvent.change(await screen.findByLabelText(/6-digit code/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.queryByLabelText(/6-digit code/)).toBeNull());
  });
});

describe('ActivityReporter', () => {
  it('reports only what the person does, and at most once a minute', () => {
    vi.useFakeTimers();
    const post = vi.spyOn(apiClient, 'POST').mockResolvedValue({} as never);
    const { unmount } = render(<ActivityReporter />);
    vi.advanceTimersByTime(10 * 60_000);
    expect(post).not.toHaveBeenCalled();

    fireEvent.pointerDown(window);
    fireEvent.keyDown(window, { key: 'a' });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toBe('/api/me/activity');

    vi.advanceTimersByTime(60_000);
    fireEvent.wheel(window);
    expect(post).toHaveBeenCalledTimes(2);

    unmount();
    vi.advanceTimersByTime(60_000);
    fireEvent.pointerDown(window);
    expect(post).toHaveBeenCalledTimes(2);
  });
});
