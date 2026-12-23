import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { MaskedField } from '../../components/sentinel/core/masked-field';

describe('MaskedField', () => {
  it('renders masked state initially', () => {
    render(<MaskedField value="SECRET_DATA" reason="CLASSIFIED" />);
    expect(screen.getByText('CLASSIFIED')).toBeDefined();
    expect(screen.queryByText('SECRET_DATA')).toBeNull();
  });

  it('unmasks when button is clicked (no async handler)', async () => {
    render(<MaskedField value="SECRET_DATA" />);
    const button = screen.getByRole('button');
    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.getByText('SECRET_DATA')).toBeDefined();
    });
  });

  it('handles async unmask request approval', async () => {
    const mockRequest = vi.fn().mockResolvedValue(true);
    render(<MaskedField value="SECRET_DATA" onUnmaskRequest={mockRequest} />);
    
    const button = screen.getByRole('button');
    fireEvent.click(button);
    
    expect(mockRequest).toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByText('SECRET_DATA')).toBeDefined();
    });
  });

  it('remains masked if async unmask request is denied', async () => {
    const mockRequest = vi.fn().mockResolvedValue(false);
    render(<MaskedField value="SECRET_DATA" reason="DENIED_REASON" onUnmaskRequest={mockRequest} />);
    
    const button = screen.getByRole('button');
    fireEvent.click(button);
    
    expect(mockRequest).toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByText('DENIED_REASON')).toBeDefined();
      expect(screen.queryByText('SECRET_DATA')).toBeNull();
    });
  });
});
