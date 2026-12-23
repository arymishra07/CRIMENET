import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Answer } from '@/features/agent-chat/components/answer';

describe('an answer that cites the case chart', () => {
  it('opens the chart statement behind the label', () => {
    render(
      <Answer
        onOpenFile={vi.fn()}
        message={{
          id: 'm1',
          role: 'agent',
          content: 'Imran is associated with Kavita [G1].',
          sources: [{ label: 'G1', chunkId: 'graph:1', evidenceFileId: null, fileName: null, page: null, text: 'Imran is recorded as associated with Kavita.' }],
        }}
      />,
    );
    expect(screen.getByText('Case chart')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show source G1' }));
    expect(screen.getByText('Imran is recorded as associated with Kavita.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open file' })).not.toBeInTheDocument();
  });
});
