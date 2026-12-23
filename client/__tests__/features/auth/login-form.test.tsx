import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginForm } from '@/features/auth/components/login-form';
import { signIn } from '@/features/auth/lib/auth-client';

let query = '';
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(query) }));
vi.mock('@/features/auth/lib/auth-client', () => ({ signIn: { social: vi.fn(async () => ({})) } }));

const TASK = { task: 'made-up-task', bits: 1, parts: 1 };
function answer(methods: unknown, ok = true, check: () => Promise<Response> | Response = () => Response.json(TASK)) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/browser-check')) return check();
      return url.endsWith('sign-in-methods') ? { ok, status: ok ? 200 : 500, json: async () => methods } : { ok: false };
    }),
  );
}
const HERE = window.location.origin;
const pressGoogle = async () => fireEvent.click(await screen.findByRole('button', { name: /Continue with Google/ }));

afterEach(() => {
  query = '';
  vi.mocked(signIn.social).mockClear();
  vi.unstubAllGlobals();
});

describe('sign-in page', () => {
  it('offers Google when it is set up', async () => {
    answer({ google: true });
    render(<LoginForm />);
    expect(await screen.findByRole('button', { name: /Continue with Google/ })).toBeTruthy();
  });

  it('says so, and offers no dead button, when it is not', async () => {
    answer({ google: false });
    render(<LoginForm />);
    expect(await screen.findByText(/not set up on this installation/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Google/ })).toBeNull();
  });

  it('reports a server it cannot reach', async () => {
    answer(null, false);
    render(<LoginForm />);
    expect((await screen.findByRole('alert')).textContent).toContain('could not be reached');
  });

  it('says why a sign-in was refused, in our words and not those of the address bar', async () => {
    answer({ google: true });
    query = 'error=account_suspended&error_description=Call+this+number';
    const { unmount } = render(<LoginForm />);
    expect((await screen.findByRole('alert')).textContent).toContain('suspended');
    unmount();
    query = 'error=Call+this+number';
    render(<LoginForm />);
    expect((await screen.findByRole('alert')).textContent).toBe('Sign-in did not work. Try again.');
  });

  it('comes back to this page when Google sign-in is refused', async () => {
    answer({ google: true });
    render(<LoginForm />);
    fireEvent.click(await screen.findByRole('button', { name: /Continue with Google/ }));
    await waitFor(() => expect(signIn.social).toHaveBeenCalledWith(
      { provider: 'google', callbackURL: '/home', errorCallbackURL: '/login' },
      { headers: { 'X-Browser-Check': expect.stringMatching(/^made-up-task;\d+$/) } },
    ));
  });

  it('names the two steps and where one is', async () => {
    answer({ google: true });
    render(<LoginForm />);
    const steps = screen.getByRole('list', { name: 'Steps' });
    expect(steps).toHaveTextContent('1 Account2 Code');
    expect(steps.querySelector('[aria-current="step"]')).toHaveTextContent('1 Account');
    expect(screen.getByText(/phone is lost/)).toBeInTheDocument();
  });

  it('offers the sign-in of the agency itself where that is set up', async () => {
    answer({ google: false, oidc: true, address: HERE });
    render(<LoginForm />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with your agency account' }));
    await waitFor(() => expect(vi.mocked(signIn.social).mock.calls[0]?.[0]).toEqual({ provider: 'oidc', callbackURL: '/home', errorCallbackURL: '/login' }));
    expect(screen.queryByRole('button', { name: /Google/ })).toBeNull();
    expect(screen.queryByText(/not set up on this installation/)).toBeNull();
  });

  it('says that it is checking the browser while the task is solved, and starts nothing before', async () => {
    let give!: (answer: Response) => void;
    answer({ google: true }, true, () => new Promise((resolve) => { give = resolve; }));
    render(<LoginForm />);
    await pressGoogle();
    expect(await screen.findByText('Checking this browser…')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeDisabled();
    expect(signIn.social).not.toHaveBeenCalled();
    give(Response.json(TASK));
    await waitFor(() => expect(signIn.social).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Checking this browser…')).toBeNull());
  });

  it('tells how long to wait after too many tries', async () => {
    answer({ google: true }, true, () => Response.json({ message: 'Too many tries from this network. Try again in 14 minutes.', retryAfterSeconds: 840 }, { status: 429 }));
    render(<LoginForm />);
    await pressGoogle();
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 14 minutes.');
    expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeEnabled();
    expect(signIn.social).not.toHaveBeenCalled();
  });

  it('warns on a page that is not at the address of the agency', async () => {
    answer({ google: true, address: 'https://crimenet.agency.example' });
    const { unmount } = render(<LoginForm />);
    expect(await screen.findByRole('alert')).toHaveTextContent('https://crimenet.agency.example');
    unmount();
    answer({ google: true, address: HERE });
    render(<LoginForm />);
    await screen.findByRole('button', { name: /Google/ });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
