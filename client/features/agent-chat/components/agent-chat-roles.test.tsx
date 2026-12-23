import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentChatPanel } from './agent-chat-panel';

const role = vi.hoisted(() => ({ actions: [] as string[] }));
vi.mock('@/lib/hooks/use-can', () => ({
  useCan: (_resource: string, action: string) => role.actions.includes(action),
  usePermissions: () => ({ isPending: false }),
}));

const fetchMock = vi.fn();
const ask = (question: string) => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Your question' }), { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentChatPanel caseId="case-1" />
    </QueryClientProvider>,
  );

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('asking by role', () => {
  it('sends a read-only role to the question route, not the change route', async () => {
    role.actions = ['read'];
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { results: [{ answer: 'Two people are named.' }], sources: [] } }) });
    show();
    expect(screen.queryByRole('button', { name: 'Attach a file' })).not.toBeInTheDocument();
    ask('Who is named?');
    expect(await screen.findByText('Two people are named.')).toBeInTheDocument();
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/nl-query');
    expect(JSON.parse(options.body)).toEqual({ caseId: 'case-1', question: 'Who is named?' });
  });

  it('tells a read-only role that a change is not theirs to make', async () => {
    role.actions = ['read'];
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({ message: 'Use the case chat.' }) });
    show();
    ask('Link A to B');
    expect(await screen.findByRole('alert')).toHaveTextContent('your role cannot make');
  });

  it('keeps the change route for a role that may propose changes', async () => {
    role.actions = ['read', 'proposeWrite'];
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { results: [{ answer: 'Noted.' }], sources: [] } }) });
    show();
    ask('Who is named?');
    expect(await screen.findByText('Noted.')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/nl-query/chat');
  });

  it('says plainly when the role may not ask at all', () => {
    role.actions = [];
    show();
    expect(screen.getByRole('alert')).toHaveTextContent('Your role cannot ask about cases.');
    expect(screen.getByRole('textbox', { name: 'Your question' })).toBeDisabled();
  });
});
