import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecondFactorPage } from '@/features/auth/components/second-factor-page';

let query = '';
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(query), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/features/auth/lib/auth-client', () => ({ signOut: vi.fn() }));

const calls: { path: string; body: unknown }[] = [];
const checks: unknown[] = [];
let task: () => Response = () => Response.json({ task: 'made-up-task', bits: 1, parts: 1 });
let status = { required: true, enrolled: false, verified: false, fresh: false };
let own: Record<string, unknown> | null = null;
let replies: Record<string, { status?: number; body: unknown }> = {};
const go = vi.fn();

beforeEach(() => {
  query = '';
  calls.length = 0;
  checks.length = 0;
  task = () => Response.json({ task: 'made-up-task', bits: 1, parts: 1 });
  replies = {};
  own = null;
  go.mockReset();
  vi.stubGlobal('location', { ...window.location, pathname: '/mfa', assign: go });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace('/api/auth', '');
    if (path === '/second-factor/status') return Response.json(status);
    if (path === '/second-factor/authenticator') return Response.json(own);
    if (path === '/browser-check') {
      checks.push(JSON.parse(String(init?.body)));
      return task();
    }
    calls.push({ path, body: JSON.parse(String(init?.body)) });
    const reply = replies[path] ?? { body: { status: true } };
    return Response.json(reply.body, { status: reply.status ?? 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('two-step verification page', () => {
  it('sets up an authenticator, then shows the backup codes before going on', async () => {
    status = { required: true, enrolled: false, verified: false, fresh: false };
    query = 'callbackUrl=/cases';
    replies['/two-factor/enable'] = {
      body: { totpURI: 'otpauth://totp/x?secret=ABCDEFGH&issuer=x', qr: 'data:image/png;base64,AAAA', backupCodes: ['aaaaa-11111', 'bbbbb-22222'] },
    };
    render(<SecondFactorPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Set up/ }));
    expect(await screen.findByRole('img', { name: /QR code/ })).toHaveAttribute('src', 'data:image/png;base64,AAAA');
    expect(screen.getByText('ABCDEFGH')).toBeInTheDocument();
    expect(screen.queryByText('aaaaa-11111')).toBeNull();
    type(/6-digit code/, '123 456');
    press(/Confirm/);
    expect(await screen.findByText('aaaaa-11111')).toBeInTheDocument();
    expect(calls.at(-1)).toEqual({ path: '/two-factor/verify-totp', body: { code: '123456' } });
    expect(go).not.toHaveBeenCalled();
    press(/saved these codes/);
    expect(go).toHaveBeenCalledWith('/cases');
  });

  it('asks an enrolled person for a code and stays put on a wrong one', async () => {
    status = { required: true, enrolled: true, verified: false, fresh: false };
    replies['/two-factor/verify-totp'] = { status: 401, body: { code: 'INVALID_CODE', message: 'Invalid code' } };
    render(<SecondFactorPage />);
    await screen.findByLabelText(/6-digit code/);
    type(/6-digit code/, '000000');
    press(/Confirm/);
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid code');
    expect(go).not.toHaveBeenCalled();
    replies = {};
    press(/Confirm/);
    await waitFor(() => expect(go).toHaveBeenCalledWith('/home'));
  });

  it('takes a backup code', async () => {
    status = { required: true, enrolled: true, verified: false, fresh: false };
    render(<SecondFactorPage />);
    fireEvent.click(await screen.findByRole('button', { name: /backup code/ }));
    type(/Backup code/, ' aaaaa-11111 ');
    press(/Confirm/);
    await waitFor(() => expect(calls.at(-1)).toEqual({ path: '/two-factor/verify-backup-code', body: { code: 'aaaaa-11111' } }));
  });

  it('shows that this is the second step, and what to do without the phone', async () => {
    status = { required: true, enrolled: true, verified: false, fresh: false };
    const { unmount } = render(<SecondFactorPage />);
    await screen.findByLabelText(/6-digit code/);
    expect(screen.getByRole('list', { name: 'Steps' }).querySelector('[aria-current="step"]')).toHaveTextContent('2 Code');
    expect(screen.getByText(/Phone lost/)).toHaveTextContent(/backup code.*administrator/);
    unmount();
    // Later visits, to change something, are no step of a sign-in.
    status = { required: true, enrolled: true, verified: true, fresh: true };
    render(<SecondFactorPage />);
    await screen.findByRole('button', { name: /Continue/ });
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull();
  });

  it('checks the browser for each kind of code, and tells how long to wait', async () => {
    status = { required: true, enrolled: true, verified: false, fresh: false };
    render(<SecondFactorPage />);
    await screen.findByLabelText(/6-digit code/);
    type(/6-digit code/, '123456');
    task = () => Response.json({ code: 'MFA_LOCKED', message: 'Too many wrong codes. Try again in 9 minutes.', retryAfterSeconds: 540 }, { status: 429 });
    press(/Confirm/);
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 9 minutes.');
    expect(calls).toEqual([]);
    press(/backup code/);
    type(/Backup code/, 'aaaaa-11111');
    press(/Confirm/);
    await waitFor(() => expect(checks).toEqual([{ purpose: 'code' }, { purpose: 'backup-code' }]));
  });

  it('never leaves the site for a return address', async () => {
    status = { required: true, enrolled: true, verified: false, fresh: false };
    query = 'callbackUrl=//elsewhere.example';
    render(<SecondFactorPage />);
    await screen.findByLabelText(/6-digit code/);
    type(/6-digit code/, '123456');
    press(/Confirm/);
    await waitFor(() => expect(go).toHaveBeenCalledWith('/home'));
  });

  it('gives new backup codes to someone who has just confirmed', async () => {
    status = { required: true, enrolled: true, verified: true, fresh: true };
    replies['/two-factor/generate-backup-codes'] = { body: { status: true, backupCodes: ['ccccc-33333'] } };
    render(<SecondFactorPage />);
    fireEvent.click(await screen.findByRole('button', { name: /New backup codes/ }));
    expect(await screen.findByText('ccccc-33333')).toBeInTheDocument();
  });

  it('asks for a code before it offers changes to someone who confirmed long ago', async () => {
    status = { required: true, enrolled: true, verified: true, fresh: false };
    render(<SecondFactorPage />);
    expect(await screen.findByLabelText(/6-digit code/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New backup codes/ })).toBeNull();
  });

  describe('changing the authenticator', () => {
    const age = { setUpAt: '2027-01-01T18:45:00Z', setUpBefore: null, dueAt: '2027-06-30T18:45:00Z', state: 'ok', mustReplace: false };
    const change = { changeId: 'change-1', totpURI: 'otpauth://totp/x?secret=NEWSECRET&issuer=x', qr: 'data:image/png;base64,BBBB' };
    beforeEach(() => {
      status = { required: true, enrolled: true, verified: true, fresh: true };
      own = age;
      replies['/second-factor/replace/start'] = { body: change };
    });

    it('shows the age in Indian time and keeps the old one until the new one is confirmed', async () => {
      replies['/second-factor/replace/confirm'] = { status: 401, body: { code: 'INVALID_CODE', message: 'Wrong code.' } };
      render(<SecondFactorPage />);
      expect(await screen.findByText(/^0?2 Jan 2027, 00:15 IST$/)).toBeInTheDocument();
      expect(screen.getByText(/^0?1 Jul[y]? 2027, 00:15 IST$/)).toBeInTheDocument();
      press(/Change authenticator/);
      expect(await screen.findByText('NEWSECRET')).toBeInTheDocument();
      expect(screen.getByText(/The old one works until/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /backup code/ })).toBeNull();
      type(/6-digit code/, '111 111');
      press(/Confirm/);
      expect(await screen.findByRole('alert')).toHaveTextContent('Wrong code.');
      expect(calls.at(-1)).toEqual({ path: '/second-factor/replace/confirm', body: { changeId: 'change-1', code: '111111' } });

      replies['/second-factor/replace/confirm'] = { body: { backupCodes: ['ddddd-44444'] } };
      press(/Confirm/);
      expect(await screen.findByText('ddddd-44444')).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('old backup codes no longer work');
      expect(go).not.toHaveBeenCalled();
    });

    it('can be stopped', async () => {
      render(<SecondFactorPage />);
      fireEvent.click(await screen.findByRole('button', { name: /Change authenticator/ }));
      fireEvent.click(await screen.findByRole('button', { name: /Stop and keep the old one/ }));
      expect(await screen.findByRole('button', { name: /Continue/ })).toBeInTheDocument();
      expect(calls.map((call) => call.path)).toEqual(['/second-factor/replace/start']);
    });

    it('is all that is offered when it is overdue at sign-in', async () => {
      status = { required: true, enrolled: true, verified: false, fresh: false };
      query = 'callbackUrl=/cases';
      render(<SecondFactorPage />);
      await screen.findByLabelText(/6-digit code/);
      own = { ...age, state: 'overdue', mustReplace: true };
      status = { required: true, enrolled: true, verified: true, fresh: true };
      type(/6-digit code/, '123456');
      press(/Confirm/);
      expect(await screen.findByRole('button', { name: /Change authenticator/ })).toBeInTheDocument();
      expect(screen.getByText(/has to be changed before you go on/)).toBeInTheDocument();
      expect(screen.getByText(/\(overdue\)/)).toBeInTheDocument();
      for (const name of [/Continue/, /New backup codes/, /Remove/]) expect(screen.queryByRole('button', { name })).toBeNull();
      expect(go).not.toHaveBeenCalled();
    });

    it('says when nobody knows how old it is', async () => {
      own = { ...age, setUpAt: null, setUpBefore: '2026-12-23T12:00:00Z' };
      render(<SecondFactorPage />);
      expect(await screen.findByText(/^Before 23 Dec 2026, 17:30 IST$/)).toBeInTheDocument();
    });
  });
});
