import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LandingPage } from '@/features/landing/components/landing-page';
import { FILES, LINES, NODES } from '@/features/landing/components/sample-case';

beforeAll(() => {
  // The chart library measures its container; the test browser cannot.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(cleanup);

describe('Landing page', () => {
  it('offers sign in and says the chart is invented', () => {
    render(<LandingPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Every line on the chart leads back to a file.');
    expect(screen.getByRole('link', { name: 'Sign in to your cases' })).toHaveAttribute('href', '/login');
    expect(screen.getByText('Invented sample case')).toBeInTheDocument();
  });

  it('shows the source of the line that is picked', () => {
    render(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: '₹5,000' }));
    expect(screen.getByText('statement.csv, row 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'may use' }));
    expect(screen.getByText('Inferred from fir.pdf and calls.csv')).toBeInTheDocument();
  });

  it('gives every line a source, and every end of a line a node', () => {
    const files = new Set(FILES.map((f) => f.id));
    const nodes = new Set(NODES.map((n) => n.id));
    for (const line of LINES) {
      expect(files.has(line.file), line.id).toBe(true);
      expect(line.where && line.text, line.id).toBeTruthy();
      expect(nodes.has(line.source) && nodes.has(line.target), line.id).toBe(true);
    }
  });
});
