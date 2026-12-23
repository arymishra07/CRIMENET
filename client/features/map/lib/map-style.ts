/**
 * MapLibre style specifications for dark / light / grayscale themes.
 * All resources (sprites, glyphs) are self-hosted under /tiles/ in the public directory.
 *
 * BOUNDARY COMPLIANCE NOTE:
 * -------------------------
 * The PMTiles basemap is built from OpenStreetMap data (ODbL licensed).
 * OSM's depiction of India's international boundaries (including Jammu & Kashmir,
 * Arunachal Pradesh, Aksai Chin, and the maritime boundary) may not match the
 * Government of India's official Survey of India (SOI) approved maps.
 *
 * OPERATORS MUST:
 * 1. Verify boundary compliance with Indian law (IT Act 2000, Maps and Surveys Act, 1961).
 * 2. Supply SOI-approved boundaries in the basemap before official use. There is no
 *    boundary overlay: the database holds no boundary geometry.
 * 3. Do NOT ship the OSM boundary layer as the authoritative depiction in official contexts.
 */

import type { StyleSpecification } from 'maplibre-gl';
import type { MapTheme } from './map-config';

interface ThemePalette {
  background: string;
  water: string;
  waterway: string;
  landcover: string;
  road_minor: string;
  road_major: string;
  building: string;
  label: string;
  boundary: string;
}

const PALETTES: Record<MapTheme, ThemePalette> = {
  dark: {
    background: '#0d1117',
    water: '#1a2635',
    waterway: '#1e3045',
    landcover: '#131a20',
    road_minor: '#1f2937',
    road_major: '#374151',
    building: '#1c2530',
    label: '#94a3b8',
    boundary: '#374151',
  },
  light: {
    background: '#f8f9fa',
    water: '#b3cde0',
    waterway: '#91b5c9',
    landcover: '#e8f0e0',
    road_minor: '#d1d5db',
    road_major: '#9ca3af',
    building: '#e5e7eb',
    label: '#374151',
    boundary: '#9ca3af',
  },
  grayscale: {
    background: '#f1f1f1',
    water: '#c0c0c0',
    waterway: '#b0b0b0',
    landcover: '#e0e0e0',
    road_minor: '#cccccc',
    road_major: '#999999',
    building: '#d5d5d5',
    label: '#555555',
    boundary: '#aaaaaa',
  },
};

/** A blank background, for a server that has no street map tiles installed. */
export function getPlainStyle(theme: MapTheme): StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': PALETTES[theme].background } }],
  };
}

export async function hasBasemap(tilesUrl: string): Promise<boolean> {
  try {
    const reply = await fetch(tilesUrl.replace(/^pmtiles:\/\//, ''), { method: 'HEAD' });
    return reply.ok;
  } catch {
    return false;
  }
}

export function getMapStyle(
  tilesUrl: string,
  theme: MapTheme,
): StyleSpecification {
  const p = PALETTES[theme];
  const sourceUrl = tilesUrl.startsWith('pmtiles://')
    ? tilesUrl
    : `pmtiles://${tilesUrl}`;

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return {
    version: 8,
    glyphs: `${origin}/tiles/fonts/{fontstack}/{range}.pbf`,
    sprite: `${origin}/tiles/sprites/sprites`,
    sources: {
      basemap: {
        type: 'vector',
        url: sourceUrl,
        attribution: 'Map data \u00a9 OpenStreetMap contributors (ODbL)',
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': p.background },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'basemap',
        'source-layer': 'water',
        paint: { 'fill-color': p.water },
      },
      {
        id: 'waterway',
        type: 'line',
        source: 'basemap',
        'source-layer': 'waterway',
        paint: { 'line-color': p.waterway, 'line-width': 1 },
      },
      {
        id: 'landcover',
        type: 'fill',
        source: 'basemap',
        'source-layer': 'landcover',
        paint: { 'fill-color': p.landcover, 'fill-opacity': 0.6 },
      },
      {
        id: 'road-minor',
        type: 'line',
        source: 'basemap',
        'source-layer': 'transportation',
        filter: ['in', 'class', 'minor', 'service', 'track'],
        paint: { 'line-color': p.road_minor, 'line-width': 1 },
      },
      {
        id: 'road-major',
        type: 'line',
        source: 'basemap',
        'source-layer': 'transportation',
        filter: ['in', 'class', 'primary', 'secondary', 'trunk', 'motorway'],
        paint: { 'line-color': p.road_major, 'line-width': 1.5 },
      },
      {
        id: 'building',
        type: 'fill',
        source: 'basemap',
        'source-layer': 'building',
        paint: { 'fill-color': p.building, 'fill-opacity': 0.8 },
      },
      {
        id: 'boundary',
        type: 'line',
        source: 'basemap',
        'source-layer': 'boundary',
        filter: ['==', 'admin_level', 4],
        paint: { 'line-color': p.boundary, 'line-width': 1, 'line-dasharray': [3, 2] },
      },
      {
        id: 'label-place',
        type: 'symbol',
        source: 'basemap',
        'source-layer': 'place',
        filter: ['in', 'class', 'city', 'town', 'village'],
        layout: {
          'text-field': ['get', 'name:en'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
        },
        paint: { 'text-color': p.label, 'text-halo-color': p.background, 'text-halo-width': 1 },
      },
    ],
  };
}
