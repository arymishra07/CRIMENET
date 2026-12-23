import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { AgentChatPanel } from './agent-chat-panel';

vi.mock('../hooks/use-agent-chat', () => ({
  useAgentChat: () => ({
    messages: [
      {
        id: '1',
        role: 'agent',
        content: 'The number is 9800012345 [C1]. Nothing supports [C7].',
        groundednessScore: null,
        sources: [{ label: 'C1', chunkId: 'a', evidenceFileId: 'f1', fileName: 'statement.pdf', page: 4, text: 'Contact number: 9800012345.' }],
      },
      { id: '2', role: 'agent', isError: true, content: 'The language model is not configured.' },
    ],
    sendMessage: vi.fn(),
    isAwaitingApproval: false,
    isLoading: false,
    approveProposal: vi.fn(),
    rejectProposal: vi.fn(),
  }),
}));

vi.mock('@/lib/hooks/use-can', () => ({ useCan: () => true, usePermissions: () => ({ isPending: false }) }));
vi.mock('./cited-file', () => ({ CitedFile: ({ evidenceFileId, page }: { evidenceFileId: string; page: number }) => <p>file {evidenceFileId} page {page}</p> }));

describe('AgentChatPanel answers', () => {
  it('opens the passage behind a citation, and the file it came from', () => {
    render(<AgentChatPanel caseId="case-1" />);
    expect(screen.queryByText('Contact number: 9800012345.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show source C1' }));
    expect(screen.getByText('Contact number: 9800012345.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open file' }));
    expect(screen.getByText('file f1 page 4')).toBeInTheDocument();
  });

  it('offers no button for a citation that has no source', () => {
    render(<AgentChatPanel caseId="case-1" />);
    expect(screen.queryByRole('button', { name: 'Show source C7' })).toBeNull();
  });

  it('says when an answer was not checked, and why a question failed', () => {
    render(<AgentChatPanel caseId="case-1" />);
    expect(screen.getByText(/could not be checked against its sources/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('The language model is not configured.');
  });
});
