import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { HashBadge } from '../../components/sentinel/core/hash-badge';

describe('HashBadge', () => {
  it('renders the truncated hash correctly', () => {
    render(<HashBadge hash="1234567890abcdef1234567890abcdef" truncateAt={4} />);
    expect(screen.getByText('1234...cdef')).toBeDefined();
  });

  it('renders the verified shield when verified is true', () => {
    const { container } = render(<HashBadge hash="1234" verified />);
    expect(container.querySelector('.text-verified')).toBeDefined();
  });

  it('copies the hash when the button is clicked', () => {
    const writeTextMock = vi.fn();
    Object.assign(navigator, {
      clipboard: { writeText: writeTextMock },
    });

    render(<HashBadge hash="secret-hash" />);
    const copyButton = screen.getByRole('button', { name: /copy hash/i });
    fireEvent.click(copyButton);

    expect(writeTextMock).toHaveBeenCalledWith('secret-hash');
  });
});
