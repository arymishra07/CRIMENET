import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LastSignIn } from '@/features/auth/components/last-sign-in';

const entry = { id: 'entry-1', at: '2026-12-22T08:35:00Z', address: '198.51.100.7' as string | null };
let posts: string[] = [];
function server(data: unknown, notMe = 200) {
  posts = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ success: true, data });
    posts.push(url);
    return Response.json(notMe === 200 ? { success: true, data: { sessionsEnded: 2 } } : { message: 'x' }, { status: notMe });
  }));
}
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());
const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

describe('the last sign-in', () => {
  it('is shown with its time and address after signing in', async () => {
    server(entry);
    render(<LastSignIn />);
    expect(await screen.findByRole('region', { name: 'Last sign-in' })).toHaveTextContent('22 Dec 2026, 14:05 IST from 198.51.100.7');
  });

  it('leaves the address out where it is not known', async () => {
    server({ ...entry, address: null });
    render(<LastSignIn />);
    expect(await screen.findByRole('region', { name: 'Last sign-in' })).not.toHaveTextContent('from');
  });

  it('goes away once it was recognised, and comes back for the next one', async () => {
    server(entry);
    const first = render(<LastSignIn />);
    await press('This was me');
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();
    const second = render(<LastSignIn />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(second.container).toBeEmptyDOMElement();
    second.unmount();
    server({ ...entry, id: 'entry-2' });
    render(<LastSignIn />);
    expect(await screen.findByRole('region', { name: 'Last sign-in' })).toBeInTheDocument();
    expect(posts).toEqual([]);
  });

  it('ends the other sign-ins when it was not them, and says what to do next', async () => {
    server(entry);
    render(<LastSignIn />);
    await press('This was not me');
    const said = await screen.findByRole('alert');
    expect(said).toHaveTextContent('Your other sign-ins have been ended');
    expect(said).toHaveTextContent(/supervisor/);
    expect(screen.getByRole('link', { name: /authenticator/ })).toHaveAttribute('href', '/mfa');
    expect(posts).toEqual(['/api/me/not-me']);
  });

  it('says so when that did not work', async () => {
    server(entry, 500);
    render(<LastSignIn />);
    await press('This was not me');
    expect(await screen.findByRole('alert')).toHaveTextContent('did not work');
    expect(screen.getByRole('button', { name: 'This was not me' })).toBeEnabled();
  });

  it('is silent at the first sign-in', async () => {
    server(null);
    const { container } = render(<LastSignIn />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
  });
});
