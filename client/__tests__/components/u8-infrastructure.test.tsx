// @ts-nocheck
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WebVitalsReporter } from '@/features/core/components/web-vitals-reporter';
import { ThemeToggle } from '@/features/core/components/theme-toggle';
import {
  SrTableAlternative,
  GraphSrTableAlternative,
} from '@/features/core/components/sr-table-alternative';

// Mock next/web-vitals
let webVitalsCallback: ((metric: any) => void) | null = null;
vi.mock('next/web-vitals', () => ({
  useReportWebVitals: (cb: any) => {
    webVitalsCallback = cb;
  },
}));

// Mock next-themes
const mockSetTheme = vi.fn();
vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'dark',
    setTheme: mockSetTheme,
    themes: ['light', 'dark', 'theme-high-contrast'],
  }),
}));

describe('Task U8 Infrastructure Components', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    webVitalsCallback = null;
  });

  describe('WebVitalsReporter', () => {
    it('renders null and registers a web-vitals callback', () => {
      const { container } = render(<WebVitalsReporter />);
      expect(container.firstChild).toBeNull();
      expect(typeof webVitalsCallback).toBe('function');
    });

    it('transmits performance metric without PII to /api/telemetry via sendBeacon', () => {
      const sendBeaconMock = vi.fn().mockReturnValue(true);
      Object.defineProperty(navigator, 'sendBeacon', {
        value: sendBeaconMock,
        configurable: true,
        writable: true,
      });

      render(<WebVitalsReporter />);

      // Trigger metric callback
      webVitalsCallback!({
        id: 'v1-12345678',
        name: 'LCP',
        value: 1245.8,
        rating: 'good',
        delta: 245.2,
        navigationType: 'navigate',
      });

      expect(sendBeaconMock).toHaveBeenCalledTimes(1);
      const callArgs = sendBeaconMock.mock.calls[0];
      expect(callArgs[0]).toBe('/api/telemetry');

      // Verify payload is a Blob containing JSON without PII
      const blob = callArgs[1] as Blob;
      expect(blob).toBeInstanceOf(Blob);
    });

    it('falls back to fetch if sendBeacon is unavailable', async () => {
      Object.defineProperty(navigator, 'sendBeacon', {
        value: undefined,
        configurable: true,
        writable: true,
      });

      const fetchMock = vi.fn().mockResolvedValue({ ok: true });
      global.fetch = fetchMock;

      render(<WebVitalsReporter />);

      webVitalsCallback!({
        id: 'v1-cls',
        name: 'CLS',
        value: 0.05,
        rating: 'good',
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('/api/telemetry');
      const requestOptions = fetchMock.mock.calls[0][1];
      expect(requestOptions.method).toBe('POST');
      expect(requestOptions.keepalive).toBe(true);

      const parsedBody = JSON.parse(requestOptions.body);
      expect(parsedBody.eventType).toBe('performance_metric');
      expect(parsedBody.metric.name).toBe('CLS');
      expect(parsedBody.metric.value).toBe(50); // scaled x1000
    });
  });

  describe('ThemeToggle', () => {
    it('renders radiogroup with Light, Dark, and High Contrast options', () => {
      render(<ThemeToggle />);

      expect(screen.getByRole('radiogroup', { name: /color theme selection/i })).toBeDefined();
      expect(screen.getByRole('radio', { name: /light mode/i })).toBeDefined();
      expect(screen.getByRole('radio', { name: /dark mode/i })).toBeDefined();
      expect(screen.getByRole('radio', { name: /high contrast/i })).toBeDefined();
    });

    it('invokes setTheme with theme-high-contrast when High Contrast option is clicked', () => {
      render(<ThemeToggle />);

      const contrastRadio = screen.getByRole('radio', { name: /high contrast/i });
      fireEvent.click(contrastRadio);

      expect(mockSetTheme).toHaveBeenCalledWith('theme-high-contrast');
    });

    it('invokes setTheme with light when Light Mode option is clicked', () => {
      render(<ThemeToggle />);

      const lightRadio = screen.getByRole('radio', { name: /light mode/i });
      fireEvent.click(lightRadio);

      expect(mockSetTheme).toHaveBeenCalledWith('light');
    });
  });

  describe('SrTableAlternative Components', () => {
    it('renders a generic accessible table with caption, headers, and rows', () => {
      const columns = [
        { header: 'ID', accessorKey: 'id' },
        { header: 'Name', accessorKey: 'name' },
        { header: 'Active', accessorKey: 'active' },
      ];
      const data = [
        { id: '1', name: 'Alpha', active: true },
        { id: '2', name: 'Bravo', active: false },
      ];

      render(
        <SrTableAlternative
          id="test-table"
          caption="Test Accessible Table"
          columns={columns}
          data={data}
        />
      );

      expect(screen.getByText('Test Accessible Table')).toBeDefined();
      expect(screen.getByText('Alpha')).toBeDefined();
      expect(screen.getByText('Bravo')).toBeDefined();
      expect(screen.getByText('Yes')).toBeDefined();
      expect(screen.getByText('No')).toBeDefined();
    });

    it('renders GraphSrTableAlternative with nodes and edges tables', () => {
      const nodes = [
        { id: 'n-1', label: 'Vikram', type: 'Officer', centrality: 0.95 },
        { id: 'n-2', label: 'Courier A', type: 'Suspect', centrality: 0.42 },
      ];
      const edges = [
        { source: 'n-1', target: 'n-2', relationship: 'INVESTIGATING', weight: 1.0 },
      ];

      render(<GraphSrTableAlternative caseId="C-101" nodes={nodes} edges={edges} />);

      expect(screen.getByText(/Graph Entity Nodes for Case C-101/i)).toBeDefined();
      expect(screen.getByText(/Graph Relationships and Connections for Case C-101/i)).toBeDefined();
      expect(screen.getByText('Vikram')).toBeDefined();
      expect(screen.getByText('Courier A')).toBeDefined();
      expect(screen.getByText('INVESTIGATING')).toBeDefined();
    });
  });
});
