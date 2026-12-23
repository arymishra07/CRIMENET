'use client';

import { approvedTilesUrl } from '@/lib/config/own-hosts';

/**
 * Map configuration from environment variables.
 * Override defaults per-deployment via NEXT_PUBLIC_* env vars.
 *
 * NEXT_PUBLIC_MAP_TILES_URL  — URL or pmtiles:// path to the India PMTiles basemap
 * NEXT_PUBLIC_IN_BOUNDARY_HOSTS — hosts of your own that may serve that file; any other is not used
 * NEXT_PUBLIC_MAP_STYLE      — 'dark' | 'light' | 'grayscale'
 * NEXT_PUBLIC_MAP_INITIAL_VIEW — JSON: { longitude, latitude, zoom, bearing, pitch }
 *
 * The initial view defaults are NOT a hard-coded city — station administrators set
 * NEXT_PUBLIC_MAP_INITIAL_VIEW to their jurisdiction's centroid in deployment config.
 */

export type MapTheme = 'dark' | 'light' | 'grayscale';

export interface ViewState {
  longitude: number;
  latitude: number;
  zoom: number;
  bearing: number;
  pitch: number;
}

function parseViewState(raw: string | undefined): ViewState {
  if (!raw) {
    // Safe fallback — geographic centre of India (no city implied)
    return { longitude: 79.0882, latitude: 21.1458, zoom: 5, bearing: 0, pitch: 0 };
  }
  try {
    const parsed = JSON.parse(raw);
    return {
      longitude: Number(parsed.longitude ?? 79.0882),
      latitude: Number(parsed.latitude ?? 21.1458),
      zoom: Number(parsed.zoom ?? 5),
      bearing: Number(parsed.bearing ?? 0),
      pitch: Number(parsed.pitch ?? 0),
    };
  } catch {
    return { longitude: 79.0882, latitude: 21.1458, zoom: 5, bearing: 0, pitch: 0 };
  }
}

function parseTheme(raw: string | undefined): MapTheme {
  if (raw === 'light' || raw === 'grayscale') return raw;
  return 'dark';
}

export const MAP_TILES_URL: string =
  approvedTilesUrl(process.env.NEXT_PUBLIC_MAP_TILES_URL, process.env.NEXT_PUBLIC_IN_BOUNDARY_HOSTS) ?? '/tiles/india.pmtiles';

export const MAP_STYLE_NAME: MapTheme = parseTheme(
  process.env.NEXT_PUBLIC_MAP_STYLE,
);

export const MAP_INITIAL_VIEW: ViewState = parseViewState(
  process.env.NEXT_PUBLIC_MAP_INITIAL_VIEW,
);

export const MAP_ATTRIBUTION =
  'Map data \u00a9 <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (ODbL)';
