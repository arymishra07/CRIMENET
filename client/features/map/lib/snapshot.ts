import type { MapboxOverlay } from '@deck.gl/mapbox';
import type { Map as MapLibre } from 'maplibre-gl';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';

/** The base map and the data drawn over it are separate canvases; copy both while they are fresh. */
function compose(map: MapLibre, overlay: MapboxOverlay | null): Promise<string> {
  return new Promise((resolve, reject) => {
    map.once('render', () => {
      const base = map.getCanvas();
      const out = document.createElement('canvas');
      out.width = base.width;
      out.height = base.height;
      const context = out.getContext('2d');
      if (!context) return reject(new Error('This browser cannot draw the image.'));
      context.drawImage(base, 0, 0);
      const top = overlay?.getCanvas();
      if (top) context.drawImage(top, 0, 0, out.width, out.height);
      resolve(out.toDataURL('image/png'));
    });
    map.triggerRepaint();
  });
}

/** Saves what the map shows as a picture. It is written to the audit log first; no record, no file. */
export async function saveSnapshot(map: MapLibre, overlay: MapboxOverlay | null): Promise<void> {
  // The browser offers its hash function only over https and on the computer itself.
  if (!crypto.subtle) throw new Error('Open CrimeNet over https to save a picture.');
  const dataUrl = await compose(map, overlay);
  const buffer = await (await fetch(dataUrl)).arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  const sha256 = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  const res = await apiClient.POST('/api/audit/snapshot', { body: { sha256, exportedAt: new Date().toISOString() }, headers: INLINE_ERRORS });
  if (res.error) throw new Error(res.error.message);

  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `crimenet-map-${Date.now()}.png`;
  link.click();
}
