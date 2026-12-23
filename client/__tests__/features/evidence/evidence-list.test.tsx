import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { VaultOrchestrator } from '@/features/evidence/components/vault/vault-orchestrator';
import type { EvidenceItem } from '@/features/evidence/components/vault/vault-grid';

const file = (id: string, status: EvidenceItem['status'], statusLabel: string): EvidenceItem => ({
  id, title: `${id}.pdf`, sourceType: 'DOCUMENT', classification: null, status, statusLabel, quarantine: false, uploadedAt: '2026-01-01T20:00:00Z',
});
const files = [file('bill', 'success', 'COMPLETED'), file('letter', 'warning', 'NEEDS_REVIEW'), file('scan', 'error', 'FAILED')];
const names = () => screen.getAllByRole('button', { name: /^Open / }).map((button) => button.textContent);

describe('list of the files of a case', () => {
  it('shows only the files of the choice, and offers no choice that is empty', () => {
    render(<VaultOrchestrator data={files} />);
    expect(names()).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /Being read/ })).not.toBeInTheDocument();
    const check = screen.getByRole('button', { name: 'Need a check 1' });
    fireEvent.click(check);
    expect(check).toHaveAttribute('aria-pressed', 'true');
    expect(names()).toEqual(['letter.pdf']);
    expect(screen.getByText('1 file')).toBeInTheDocument();
  });

  it('goes back to all files when the last one of a choice has been dealt with', () => {
    const { rerender } = render(<VaultOrchestrator data={files} />);
    fireEvent.click(screen.getByRole('button', { name: 'Need a check 1' }));
    rerender(<VaultOrchestrator data={files.map((one) => (one.id === 'letter' ? file('letter', 'success', 'COMPLETED') : one))} />);
    expect(names()).toHaveLength(3);
  });

  it('keeps the choice when the view changes, and opens the file that was clicked', () => {
    const open = vi.fn();
    render(<VaultOrchestrator data={files} onOpen={open} />);
    fireEvent.click(screen.getByRole('button', { name: 'Failed or held back 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grid view' }));
    expect(names()).toEqual(['scan.pdf']);
    fireEvent.click(screen.getByRole('button', { name: 'Open scan.pdf' }));
    expect(open).toHaveBeenCalledWith(files[2]);
  });

  it('has no boxes to tick, because nothing can be done with several files at once', () => {
    render(<VaultOrchestrator data={files} />);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('shows the day in Indian time', () => {
    render(<VaultOrchestrator data={files} />);
    expect(screen.getAllByText('2 Jan 2026')).toHaveLength(3);
  });
});
