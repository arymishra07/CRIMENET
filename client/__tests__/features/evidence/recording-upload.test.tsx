import React from 'react';
import { createHash } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EvidenceTab } from '@/features/cases/components/tabs/evidence-tab';
import { WAIT } from '@/features/evidence/api/recording-upload';

const { GET, POST, PUT } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST, PUT } }));

const PART = 10;
const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const no = (status: number, message: string) => ({ error: { message }, response: { status } });
const sha = (bytes: ArrayBuffer | string) => createHash('sha256').update(typeof bytes === 'string' ? bytes : Buffer.from(new Uint8Array(bytes))).digest('hex');

let count = 0;
/** What the invented server holds. */
let server: { upload: Record<string, any> | null; arrived: Map<number, string>; refuse?: (number: number) => object | undefined; hold?: Promise<void> };
const CONTENT = 'invented-recording-of-forty-two-bytes-long';
const film = (content = CONTENT) => new File([content], 'cctv.mp4', { type: 'video/mp4' });
const kept = (change: object = {}) => ({
  id: `up-${++count}`, fileName: 'cctv.mp4', sizeBytes: CONTENT.length, partBytes: PART, partCount: 5, arrivedParts: server.arrived.size, state: 'RECEIVING',
  problem: null, startedAt: '2026-12-22T04:00:00Z', endsAt: '2026-12-25T04:00:00Z', sentAt: null, evidence: null, ...change,
});
const piece = (number: number) => CONTENT.slice((number - 1) * PART, number * PART);

beforeEach(() => {
  server = { upload: null, arrived: new Map() };
  Object.assign(WAIT, { busy: 5, lost: 1 });
  for (const mock of [GET, POST, PUT]) mock.mockReset();
  GET.mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok([{ resource: 'evidence', action: 'add' }, { resource: 'evidence', action: 'upload' }]);
    if (path === '/api/evidence/cases/{caseId}/uploads') return ok({ onePieceBytes: 20, maxBytes: 1000, uploads: server.upload ? [{ ...server.upload }] : [] });
    if (path === '/api/evidence/uploads/{uploadId}') return ok({ ...server.upload, arrived: [...server.arrived].map(([number, sha256]) => ({ number, sha256 })) });
    return ok({ items: [] });
  });
  POST.mockImplementation(async (path: string) => {
    if (path === '/api/evidence/cases/{caseId}/uploads') return ok({ ...(server.upload = kept()) });
    if (path.endsWith('/finish')) return ok(Object.assign(server.upload!, { state: 'CHECKING' }));
    if (path.endsWith('/cancel')) return ok(Object.assign(server.upload!, { state: 'CANCELLED' }));
    return ok({ results: [{ fileName: 'x', evidenceFileId: 'ev1', status: 'QUEUED' }] });
  });
  PUT.mockImplementation(async (_path: string, { params, headers, body, signal }: any) => {
    const { number } = params.path;
    await server.hold;
    signal.throwIfAborted();
    const refused = server.refuse?.(number);
    if (refused) return refused;
    expect(headers['X-Part-SHA256']).toBe(sha(body));
    server.arrived.set(number, headers['X-Part-SHA256']);
    return ok({ number, again: false });
  });
});
afterEach(cleanup);

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><EvidenceTab caseId="case-1" /></QueryClientProvider>,
);
/** The button is there once the rights of the account are known. */
async function choose(file: File) {
  fireEvent.click(await screen.findByRole('button', { name: /Upload evidence/i }));
  fireEvent.change(screen.getByLabelText('Evidence files'), { target: { files: [file] } });
}
const sent = () => PUT.mock.calls.map(([, { params }]) => params.path.number as number);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('a large recording', () => {
  it('goes in parts, the first one alone, and is not called evidence before the check', async () => {
    let sentWithFirst = 0;
    server.refuse = (number) => {
      if (number === 1) sentWithFirst = PUT.mock.calls.length;
      return undefined;
    };
    show();
    await choose(film());
    expect(await screen.findByText(/All of it has arrived and is being checked. It is not evidence yet/)).toBeInTheDocument();
    expect(sentWithFirst).toBe(1);
    expect([...server.arrived].sort(([a], [b]) => a - b)).toEqual([1, 2, 3, 4, 5].map((number) => [number, sha(piece(number))]));
    expect(POST.mock.calls.some(([path]) => path === '/api/evidence/cases/{caseId}')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
  });

  it('a small recording and any other file go the usual way', async () => {
    show();
    await choose(new File(['short'], 'short.mp4', { type: 'video/mp4' }));
    expect(await screen.findByText('Received. Status: queued')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Evidence files'), { target: { files: [new File([CONTENT], 'long.pdf', { type: 'application/pdf' })] } });
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send this file' }));
    await waitFor(() => expect(screen.getAllByText('Received. Status: queued')).toHaveLength(2));
    expect(PUT).not.toHaveBeenCalled();
  });

  it('says why a start was refused', async () => {
    POST.mockResolvedValue(no(409, 'You have 3 unfinished uploads. Finish or cancel one first.'));
    show();
    await choose(film());
    expect(await screen.findByText(/You have 3 unfinished uploads/)).toBeInTheDocument();
  });

  it('can be paused, goes on with what is missing, and can be cancelled', async () => {
    let release = () => {};
    server.refuse = (number) => {
      if (number === 1) server.hold = new Promise((resolve) => (release = resolve));
      return undefined;
    };
    show();
    await choose(film());
    await waitFor(() => expect(sent()).toHaveLength(4));
    press('Pause');
    await act(async () => release());
    expect(await screen.findByText(/^Paused at/)).toBeInTheDocument();
    expect([...server.arrived.keys()]).toEqual([1]);

    server.hold = undefined;
    PUT.mockClear();
    press('Continue');
    expect(await screen.findByText(/is being checked/)).toBeInTheDocument();
    expect(sent().sort()).toEqual([2, 3, 4, 5]);
  });

  it('is cancelled at the server, and nothing more is sent', async () => {
    server.hold = new Promise(() => {});
    show();
    await choose(film());
    await waitFor(() => expect(sent()).toHaveLength(1));
    press('Cancel upload');
    await waitFor(() => expect(screen.queryByText('cctv.mp4')).not.toBeInTheDocument());
    expect(server.upload!.state).toBe('CANCELLED');
    expect(sent()).toHaveLength(1);
  });

  it('waits when the server is busy or away, and stops at a refusal', async () => {
    let busy = 2;
    server.refuse = (number) => (number === 3 && busy-- > 0 ? no(busy ? 429 : 503, 'Too many requests.') : undefined);
    show();
    await choose(film());
    expect(await screen.findByText(/is being checked/)).toBeInTheDocument();
    expect(sent().filter((number) => number === 3)).toHaveLength(3);
    cleanup();

    server = { upload: null, arrived: new Map(), refuse: () => no(403, 'You may not add evidence to this case.') };
    PUT.mockClear();
    show();
    await choose(film());
    expect(await screen.findByText(/Stopped at .* You may not add evidence to this case./)).toBeInTheDocument();
    expect(sent()).toEqual([1]);
  });

  it('after the tab was closed says so, and goes on only with the same file', async () => {
    server.arrived = new Map([2, 4].map((number) => [number, sha(piece(number))]));
    server.upload = kept();
    show();
    expect(await screen.findByText(/stopped because its tab was closed. 2 of 5 parts have arrived and are kept until 25 Dec 2026/)).toBeInTheDocument();
    const again = () => screen.getByLabelText('Choose cctv.mp4 again');

    fireEvent.change(again(), { target: { files: [film('short')] } });
    expect(screen.getByRole('alert')).toHaveTextContent('its size is different');
    fireEvent.change(again(), { target: { files: [film(CONTENT.toUpperCase())] } });
    expect(await screen.findByText(/This is not the file the upload was started with/)).toBeInTheDocument();
    expect(PUT).not.toHaveBeenCalled();

    fireEvent.change(again(), { target: { files: [film()] } });
    expect(await screen.findByText(/is being checked/)).toBeInTheDocument();
    expect(sent().sort()).toEqual([1, 3, 5]);
  });

  it('chosen in the upload box instead, the same file goes on as well, and says that new details were not kept', async () => {
    server.arrived = new Map([1, 2].map((number) => [number, sha(piece(number))]));
    server.upload = kept();
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Upload evidence/i }));
    fireEvent.change(screen.getByLabelText('Type of record'), { target: { value: 'SURVEILLANCE' } });
    fireEvent.change(screen.getByLabelText('Evidence files'), { target: { files: [film()] } });
    expect(await screen.findByText(/is being checked/)).toBeInTheDocument();
    expect(sent().sort()).toEqual([3, 4, 5]);
    expect(POST.mock.calls.filter(([path]) => path === '/api/evidence/cases/{caseId}/uploads')).toHaveLength(0);
    expect(screen.getByText(/was already on its way, so that upload goes on. What you filled in now was not saved/)).toBeInTheDocument();
  });

  it('another file of the same name and size starts its own upload', async () => {
    server.arrived = new Map([[1, sha(piece(1))]]);
    server.upload = kept();
    show();
    await choose(film(CONTENT.toUpperCase()));
    await waitFor(() => expect(POST.mock.calls.filter(([path]) => path === '/api/evidence/cases/{caseId}/uploads')).toHaveLength(1));
  });

  it.each([
    [{ state: 'FAILED', problem: 'The stored file has 9 bytes.' }, /Not added. The stored file has 9 bytes./],
    [{ state: 'EXPIRED' }, /Not added. The time for this upload ran out/],
    [{ state: 'RECORDED', evidence: { id: 'e', duplicate: false, scanState: 'TOO_LARGE_FOR_SCANNER', locked: true } }, /too large for the virus scanner, so nobody can download it/],
    [{ state: 'RECORDED', evidence: { id: 'e', duplicate: true, scanState: 'CLEAN', locked: false } }, /Already on this case/],
    [{ state: 'RECORDED', evidence: { id: 'e', duplicate: false, scanState: 'QUARANTINED', locked: true } }, /Quarantined/],
    [{ state: 'RECORDED', evidence: { id: 'e', duplicate: false, scanState: 'SCAN_UNAVAILABLE', locked: true } }, /stays locked until a virus scan/],
  ])('ends with plain words: %o', async (change, words) => {
    server.upload = kept(change);
    show();
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel upload' })).not.toBeInTheDocument();
  });
});
