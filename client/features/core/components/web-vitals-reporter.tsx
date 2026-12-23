// @ts-nocheck
'use client';

import { useReportWebVitals } from 'next/web-vitals';

/**
 * Metric payload conforming strictly to non-PII telemetry standards.
 * Strips all user identifiers, IP addresses, credentials, or session tokens.
 */
export interface WebVitalPayload {
  id: string;
  name: string;
  value: number;
  rating?: 'good' | 'needs-improvement' | 'poor';
  delta?: number;
  navigationType?: string;
  timestamp: number;
}

/**
 * Sends web-vitals performance measurements to /api/telemetry.
 * Uses navigator.sendBeacon when supported for non-blocking telemetry on page unload,
 * falling back to fetch with keepalive: true.
 */
function sendTelemetry(payload: WebVitalPayload): void {
  try {
    const body = JSON.stringify({
      eventType: 'performance_metric',
      metric: payload,
    });

    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      const queued = navigator.sendBeacon('/api/telemetry', blob);
      if (queued) return;
    }

    if (typeof fetch !== 'undefined') {
      fetch('/api/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {
        // Telemetry failures must never disrupt user experience or throw unhandled exceptions
      });
    }
  } catch {
    // Non-blocking catch to guarantee resilience
  }
}

/**
 * WebVitalsReporter component
 * Listens for Core Web Vitals (FCP, LCP, CLS, FID, INP, TTFB) and reports them.
 */
export function WebVitalsReporter(): null {
  useReportWebVitals((metric) => {
    // Round CLS value to integer score for consistency (scaled x1000)
    const normalizedValue =
      metric.name === 'CLS' ? Math.round(metric.value * 1000) : Math.round(metric.value);

    const normalizedDelta =
      metric.delta !== undefined
        ? metric.name === 'CLS'
          ? Math.round(metric.delta * 1000)
          : Math.round(metric.delta)
        : undefined;

    const payload: WebVitalPayload = {
      id: String(metric.id),
      name: String(metric.name),
      value: normalizedValue,
      rating: metric.rating,
      delta: normalizedDelta,
      navigationType: (metric as any).navigationType,
      timestamp: Date.now(),
    };

    sendTelemetry(payload);
  });

  return null;
}

export default WebVitalsReporter;
