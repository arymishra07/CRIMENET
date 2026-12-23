/**
 * Registers the PMTiles protocol with MapLibre GL so that
 * source URLs of the form `pmtiles://...` are handled by the
 * pmtiles library instead of making network requests to that URL.
 *
 * Must be called once before creating a MapLibre map instance.
 * Safe to call multiple times (idempotent via `registered` guard).
 */

import { Protocol } from 'pmtiles';
import * as maplibregl from 'maplibre-gl';

let registered = false;

export function registerPMTilesProtocol(
  maplibre: typeof maplibregl,
): void {
  if (registered) return;
  const protocol = new Protocol();
  maplibre.addProtocol('pmtiles', protocol.tile as any);
  registered = true;
}

export function resetPMTilesProtocolForTesting(): void {
  registered = false;
}
