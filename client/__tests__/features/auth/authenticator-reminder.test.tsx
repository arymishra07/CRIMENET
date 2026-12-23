import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthenticatorReminder } from '@/features/auth/components/authenticator-reminder';
import { apiClient } from '@/lib/api/client';

const answer = (body: unknown, status = 200) => {
  const fetchMock = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};
const own = (state: string) => ({ setUpAt: '2027-01-01T00:00:00Z', setUpBefore: null, dueAt: '2027-06-30T18:45:00Z', state, mustReplace: false });
afterEach(() => vi.unstubAllGlobals());

describe('the reminder in the frame', () => {
  it('gives the date in Indian time and the way to change it', async () => {
    answer(own('due_soon'));
    render(<AuthenticatorReminder />);
    expect(await screen.findByRole('status')).toHaveTextContent(/by 0?1 July? 2027, 00:15 IST/);
    expect(screen.getByRole('link', { name: 'Change it now' })).toHaveAttribute('href', '/mfa');
  });

  it('says that it is asked for at the next sign-in, not now', async () => {
    for (const state of ['overdue', 'demanded']) {
      answer(own(state));
      const { unmount } = render(<AuthenticatorReminder />);
      expect(await screen.findByRole('status')).toHaveTextContent('at your next sign-in');
      unmount();
    }
  });

  it('is silent when there is nothing to say or nothing can be read', async () => {
    for (const [body, status] of [[own('ok'), 200], [null, 200], [{ message: 'x' }, 403]] as const) {
      const fetchMock = answer(body, status);
      const { container, unmount } = render(<AuthenticatorReminder />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      await Promise.resolve();
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});

describe('a session that has to change its authenticator first', () => {
  it('is sent to the two-step page', async () => {
    const place = { ...window.location, origin: 'http://localhost:3000', pathname: '/cases', search: '?page=2', href: '' };
    vi.stubGlobal('location', place);
    const refused = Response.json({ error: 'NEW_AUTHENTICATOR_REQUIRED' }, { status: 403 });
    await apiClient.GET('/api/users', { baseUrl: 'http://localhost:3000', fetch: async () => refused });
    expect(place.href).toBe('/mfa?callbackUrl=%2Fcases%3Fpage%3D2');
  });
});
