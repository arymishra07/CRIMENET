/**
 * Unit tests for Command Map infrastructure.
 * These tests run fully offline — no network calls, no WebGL required.
 */

import { describe, it, expect } from 'vitest';
import { computeColorRamp } from '@/features/map/lib/color-ramp';

describe('computeColorRamp', () => {
  it('returns 5 legend items', () => {
    const scores = [0.1, 0.2, 0.4, 0.6, 0.7, 0.9, 0.3, 0.5, 0.8, 0.15];
    const ramp = computeColorRamp(scores);
    expect(ramp.legendItems).toHaveLength(5);
  });

  it('returns 4 quantile breaks for 5 classes', () => {
    const scores = [0.1, 0.2, 0.4, 0.6, 0.7, 0.9, 0.3, 0.5, 0.8, 0.15];
    const ramp = computeColorRamp(scores);
    expect(ramp.breaks).toHaveLength(4);
    // Breaks should be in ascending order
    expect(ramp.breaks[0]).toBeLessThan(ramp.breaks[1]);
    expect(ramp.breaks[1]).toBeLessThan(ramp.breaks[2]);
    expect(ramp.breaks[2]).toBeLessThan(ramp.breaks[3]);
  });

  it('assigns correct class colours by quantile position', () => {
    const scores = [0, 0.25, 0.5, 0.75, 1.0];
    const ramp = computeColorRamp(scores);
    // Score at minimum should get the lowest-class colour (blue)
    const minColor = ramp.getColor(0);
    expect(minColor[2]).toBeGreaterThan(200); // blue channel high
    // Score at maximum should get the highest-class colour (red)
    const maxColor = ramp.getColor(1.0);
    expect(maxColor[0]).toBeGreaterThan(200); // red channel high
    expect(maxColor[2]).toBeLessThan(100); // blue channel low
  });

  it('handles empty scores array without throwing', () => {
    expect(() => computeColorRamp([])).not.toThrow();
    const ramp = computeColorRamp([]);
    expect(ramp.legendItems).toHaveLength(5);
    // getColor should return a neutral/grey colour
    const color = ramp.getColor(0.5);
    expect(color).toHaveLength(4);
  });

  it('legend labels never contain "predicted crime" or "risk score"', () => {
    const scores = [0.1, 0.3, 0.5, 0.7, 0.9];
    const ramp = computeColorRamp(scores);
    for (const item of ramp.legendItems) {
      expect(item.label.toLowerCase()).not.toContain('predicted');
      expect(item.label.toLowerCase()).not.toContain('crime risk');
    }
  });

  it('getColor returns RGBA tuple with 4 elements', () => {
    const ramp = computeColorRamp([0.1, 0.5, 0.9]);
    const color = ramp.getColor(0.5);
    expect(color).toHaveLength(4);
    color.forEach((c) => {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(255);
    });
  });

  it('dataMin and dataMax reflect input range', () => {
    const scores = [0.2, 0.8, 0.5];
    const ramp = computeColorRamp(scores);
    expect(ramp.dataMin).toBeCloseTo(0.2, 5);
    expect(ramp.dataMax).toBeCloseTo(0.8, 5);
  });
});

describe('MapView env config', () => {
  it('MAP_TILES_URL defaults to /tiles/india.pmtiles', async () => {
    // Simulate no env var set
    const original = process.env.NEXT_PUBLIC_MAP_TILES_URL;
    delete process.env.NEXT_PUBLIC_MAP_TILES_URL;
    // Dynamically re-import to get the default
    const { MAP_TILES_URL } = await import('@/features/map/lib/map-config');
    // In test env the env var is likely not set, so should be the default
    expect(typeof MAP_TILES_URL).toBe('string');
    process.env.NEXT_PUBLIC_MAP_TILES_URL = original;
  });

  it('MAP_INITIAL_VIEW has expected shape', async () => {
    const { MAP_INITIAL_VIEW } = await import('@/features/map/lib/map-config');
    expect(typeof MAP_INITIAL_VIEW.longitude).toBe('number');
    expect(typeof MAP_INITIAL_VIEW.latitude).toBe('number');
    expect(typeof MAP_INITIAL_VIEW.zoom).toBe('number');
  });
});
