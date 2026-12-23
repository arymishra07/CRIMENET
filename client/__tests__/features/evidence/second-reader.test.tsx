import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecondReader } from '@/features/evidence/components/detail/second-reader';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const refused = (message: string, status: number) => ({ error: { message }, response: { status } });
const PARTS = [{ part: 'fir-fields', refusal: null }, { part: 'bill-fields', refusal: null }];
const asked = (extra: object = {}) => ({ state: 'DONE', why: null, model: 'claude-opus-5-6', at: '2026-12-22T06:00:00Z', instructionInDocument: false, dropped: 0, ...extra });
const place = (extra: object = {}) => ({ field: 'firNumber', page: 1, file: '0043', picture: '0042', asked: null, third: null, ...extra });
const REPORT = { parts: PARTS, report: [place()], bill: null };
const field = (name: string, extra: object = {}) => ({ field: name, ours: null, open: 'NOT_FOUND', second: [], ...extra });
const BILL = {
  parts: PARTS, report: [],
  bill: {
    pages: [{ page: 1, asked: asked({ dropped: 2, instructionInDocument: true }), missing: [] }, { page: 2, asked: null, missing: [] }],
    fields: [
      field('total', { open: 'CONFLICTING', second: [{ page: 1, quote: '₹ 1,23,456.00', value: '123456.00', unit: 'INR', agreement: 'ONLY_SECOND_READER' }] }),
      field('invoiceId', { ours: 'ZT-0118', open: null, second: [{ page: 1, quote: 'ZT-0119', value: 'ZT-0119', agreement: 'DIFFERS' }] }),
      field('revision'), field('invoiceDate'), field('issuer'),
    ],
  },
};
let view: unknown;
let permissions: object[];

beforeEach(() => {
  view = REPORT;
  permissions = [{ resource: 'case', action: 'update' }];
  POST.mockReset().mockImplementation(async () => ok(view));
  GET.mockReset().mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok(permissions);
    if (path === '/api/evidence/{id}/second-reader') return typeof view === 'string' ? refused(view, 500) : ok(view);
    throw new Error(path);
  });
});
afterEach(cleanup);

const show = (onOpenPage?: (page: number) => void) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SecondReader fileId="ev1" onOpenPage={onOpenPage} /></QueryClientProvider>,
);
const loaded = () => waitFor(() => expect(GET.mock.calls.some(([path]) => path === '/api/evidence/{id}/second-reader')).toBe(true));

describe('the second reader on a file', () => {
  it.each([['switched off', { parts: [], report: [], bill: null }], ['there is nothing to ask', { parts: PARTS, report: [], bill: null }]])('is not shown when it is %s', async (_when, given) => {
    view = given;
    const { container } = show();
    await loaded();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it('asks about one field when told to, and not before', async () => {
    show();
    const button = await screen.findByRole('button', { name: 'Ask the second reader about FIR number' });
    expect(POST).not.toHaveBeenCalled();
    expect(screen.getByText(/sends a picture of that one field\. A name in a picture cannot be hidden/)).toBeInTheDocument();
    view = { ...REPORT, report: [place({ asked: asked(), third: { text: '0042', missing: null, sameAs: 'picture' } })] };
    fireEvent.click(button);
    expect(await screen.findByText('This is the same as the page.')).toBeInTheDocument();
    expect(POST.mock.calls[0]![1]).toMatchObject({ params: { path: { id: 'ev1' } }, body: { part: 'fir-fields', page: 1, field: 'firNumber' } });
    // Both of our own readings stay on the screen, and a stored answer is not asked for again.
    expect(screen.getByText('0043')).toBeInTheDocument();
    expect(screen.getAllByText('0042')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Ask/ })).not.toBeInTheDocument();
  });

  it('shows an error as an error, once, and lets the officer ask again', async () => {
    show();
    const why = 'The second reader did not answer in time. This is an error, not a result.';
    POST.mockImplementation(async () => {
      view = { ...REPORT, report: [place({ asked: asked({ state: 'ERROR', why, model: null }) })] };
      return refused(why, 503);
    });
    fireEvent.click(await screen.findByRole('button', { name: /FIR number/ }));
    expect(await screen.findByText('Ask again')).toBeInTheDocument();
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([why]);
  });

  it('says that a limit is reached although nothing was kept about the place', async () => {
    show();
    POST.mockResolvedValue(refused('This would pass the spending limit.', 429));
    fireEvent.click(await screen.findByRole('button', { name: /FIR number/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This would pass the spending limit.');
  });

  it('says that it could not read the place, which is an answer', async () => {
    view = { ...REPORT, report: [place({ asked: asked(), third: { text: null, missing: 'unreadable', sameAs: null } })] };
    show();
    expect(await screen.findByText('It could not read this place either.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says why nothing is sent and offers no button, also to an officer who may not change the case', async () => {
    view = { ...REPORT, parts: [{ part: 'fir-fields', refusal: 'This case is not marked routine.' }, PARTS[1]] };
    show();
    expect(await screen.findByText('Nothing is sent: This case is not marked routine.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ask/ })).not.toBeInTheDocument();
    cleanup();
    view = REPORT;
    permissions = [];
    show();
    expect(await screen.findByText('FIR number')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ask/ })).not.toBeInTheDocument();
  });

  it('shows a bill with our reading and its quotes side by side, and takes neither', async () => {
    view = BILL;
    const open = vi.fn();
    show(open);
    const total = within(await screen.findByRole('row', { name: /^Total/ }));
    expect(total.getByText('Given in two ways')).toBeInTheDocument();
    expect(total.getByText(/₹ 1,23,456\.00/)).toBeInTheDocument();
    expect(total.getByText('Read by our code as 123456.00 INR. Read by the second reader only.')).toBeInTheDocument();
    const number = within(screen.getByRole('row', { name: /^Invoice number/ }));
    expect(number.getByText('ZT-0118')).toBeInTheDocument();
    expect(number.getByText('Differs from our reading.')).toBeInTheDocument();
    fireEvent.click(number.getByRole('button', { name: 'Open page 1' }));
    expect(open).toHaveBeenCalledWith(1);
    expect(screen.getByText('2 of its quotes do not stand where it said. They were thrown away.')).toBeInTheDocument();
    expect(screen.getByText(/words that are meant for software\. They were not followed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the second reader about page 2' }));
    await waitFor(() => expect(POST.mock.calls[0]![1].body).toEqual({ part: 'bill-fields', page: 2 }));
  });

  it('says so when it cannot be loaded', async () => {
    view = 'The server did not answer.';
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('The server did not answer.');
  });
});
