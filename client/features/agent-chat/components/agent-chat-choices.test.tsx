import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentChatPanel } from './agent-chat-panel';

vi.mock('@/lib/hooks/use-can', () => ({ useCan: () => true, usePermissions: () => ({ isPending: false }) }));
vi.mock('./cited-file', () => ({ CitedFile: () => null }));
afterEach(() => vi.unstubAllGlobals());

it('offers the people a name fits, and asks again about the one picked', async () => {
  const replies = [
    {
      results: [{ answer: 'I found 2 people. Which one did you mean?' }],
      choices: [{ personId: 'p1', label: 'Ravi Kumar (suspect)' }, { personId: 'p2', label: 'Ravi Kumar (witness)' }],
    },
    { results: [{ answer: 'He called once.' }], groundednessScore: 1 },
  ];
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({ data: replies.shift() }) }));
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentChatPanel caseId="case-1" />
    </QueryClientProvider>,
  );

  fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'Did Ravi Kumar call?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Ravi Kumar (witness)' }));

  await screen.findByText('He called once.');
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  const sent = fetchMock.mock.calls.map(([, init]) => init.body as FormData);
  expect(sent[0].get('personIds')).toBeNull();
  expect(sent[1].get('question')).toBe('Did Ravi Kumar call?');
  expect(sent[1].get('personIds')).toBe('p2');
  expect(screen.queryByRole('button', { name: 'Ravi Kumar (suspect)' })).not.toBeInTheDocument();
});
