/** A file sent with a question: it counts as added only once the server has said so. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentChatPanel } from './agent-chat-panel';

vi.mock('@/lib/hooks/use-can', () => ({ useCan: () => true, usePermissions: () => ({ isPending: false }) }));
vi.mock('./cited-file', () => ({ CitedFile: () => null }));

let answer: (response: Response) => void;
beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }))));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function ask() {
  const { container } = render(<QueryClientProvider client={new QueryClient()}><AgentChatPanel caseId="case-1" /></QueryClientProvider>);
  const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
  fireEvent.change(input, { target: { files: [new File(['x'], 'voice note.opus')] } });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'What is said?' } });
  fireEvent.submit(screen.getByRole('textbox').closest('form')!);
  return input;
}

it('a voice note can be chosen, and is added when the server says so', async () => {
  expect(ask().accept).toContain('audio/*');
  expect(await screen.findByText('Being sent with the question: voice note.opus')).toBeInTheDocument();
  answer(Response.json({ data: { results: [{ answer: 'Nothing yet.' }] } }));
  expect(await screen.findByText('Added to the case: voice note.opus')).toBeInTheDocument();
});

it('a refusal does not read as added', async () => {
  ask();
  await screen.findByText(/^Being sent/);
  answer(Response.json({ message: 'The language model is not configured.' }, { status: 503 }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The language model is not configured.');
  expect(screen.getByText(/It is not known whether this file was added.*voice note.opus/)).toBeInTheDocument();
});
