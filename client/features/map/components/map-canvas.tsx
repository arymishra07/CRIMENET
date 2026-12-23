'use client';

/**
 * The drawn map: MapLibre with deck.gl over it, sharing one WebGL context. No outside tile server is
 * asked; the tiles come from the file on this server (MAP_TILES_URL), and the first view from the
 * settings, never a city written into the code.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { cn } from '@/lib/utils';
import type { CrimeZoneScore, MapIncident } from '../hooks/use-map-data';
import { useMapLayers, type LayerId, type LayerOpacity, type LayerVisibility } from '../hooks/use-map-layers';
import { computeColorRamp } from '../lib/color-ramp';
import { MAP_ATTRIBUTION, MAP_INITIAL_VIEW, MAP_STYLE_NAME, MAP_TILES_URL, type MapTheme } from '../lib/map-config';
import { getMapStyle, getPlainStyle, hasBasemap } from '../lib/map-style';
import type { MapSelection } from '../lib/panel-cases';
import { registerPMTilesProtocol } from '../lib/pmtiles-protocol';
import { saveSnapshot } from '../lib/snapshot';
import { LayerManager } from './layer-manager';
import { MapToolbar } from './map-toolbar';

if (typeof window !== 'undefined') maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');

const LAYERS: { id: LayerId; label: string }[] = [
  { id: 'h3-risk', label: 'Incident cells' },
  { id: 'incidents', label: 'Incidents' },
  { id: 'heatmap', label: 'Heat map' },
];

export function MapCanvas({ zones, incidents, onlyCase, panelOpen, onPick }: {
  zones: CrimeZoneScore[];
  incidents: MapIncident[];
  /** The case the officer came from. The map goes to its place. */
  onlyCase: string;
  panelOpen: boolean;
  onPick: (selection: MapSelection) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const [ready, setReady] = useState(false);
  /** Unknown until the server has been asked for the tile file. */
  const [basemap, setBasemap] = useState<boolean>();
  const [coordinate, setCoordinate] = useState<[number, number]>();
  const [visibility, setVisibility] = useState<LayerVisibility>({ 'h3-risk': true, incidents: true, heatmap: false });
  const [opacity, setOpacity] = useState<LayerOpacity>({ 'h3-risk': 0.85, incidents: 0.9, heatmap: 0.6 });
  const [is3D, setIs3D] = useState(false);
  const [theme, setTheme] = useState<MapTheme>(MAP_STYLE_NAME);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();

  const colorRamp = useMemo(() => computeColorRamp(zones.map((zone) => zone.riskScore)), [zones]);
  const layers = useMapLayers({ zones, incidents, colorRamp, visibility, opacity, is3D, onPick });

  useEffect(() => {
    void hasBasemap(MAP_TILES_URL).then(setBasemap);
  }, []);

  useEffect(() => {
    if (!container.current || mapRef.current) return;
    registerPMTilesProtocol(maplibregl);
    const map = new maplibregl.Map({
      container: container.current,
      style: getPlainStyle(MAP_STYLE_NAME),
      center: [MAP_INITIAL_VIEW.longitude, MAP_INITIAL_VIEW.latitude],
      zoom: MAP_INITIAL_VIEW.zoom,
      bearing: MAP_INITIAL_VIEW.bearing,
      pitch: MAP_INITIAL_VIEW.pitch,
      attributionControl: false,
    });
    map.addControl(new maplibregl.AttributionControl({ customAttribution: MAP_ATTRIBUTION }), 'bottom-right');
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    map.on('load', () => {
      const overlay = new MapboxOverlay({ layers: [], deviceProps: { webgl: { preserveDrawingBuffer: true } } });
      map.addControl(overlay as unknown as maplibregl.IControl);
      overlayRef.current = overlay;
      setReady(true);
    });
    map.on('mousemove', (event) => setCoordinate([event.lngLat.lng, event.lngLat.lat]));
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  // Goes to the recorded incidents once, and once more to each case that is asked for. After that the view is the officer's.
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    const arrived = shownFor.current !== null && (!onlyCase || shownFor.current === onlyCase);
    if (!ready || !mapRef.current || arrived || incidents.length === 0) return;
    if (onlyCase && incidents.some((incident) => incident.caseId !== onlyCase)) return;
    const bounds = new maplibregl.LngLatBounds();
    for (const incident of incidents) bounds.extend([incident.lng, incident.lat]);
    mapRef.current.fitBounds(bounds, { padding: 60, maxZoom: onlyCase ? 14 : 11, duration: 0 });
    shownFor.current = onlyCase;
  }, [ready, incidents, onlyCase]);

  useEffect(() => {
    if (ready) overlayRef.current?.setProps({ layers });
  }, [layers, ready]);

  // The style changes with the theme, and once the street map is known to exist.
  useEffect(() => {
    if (ready) mapRef.current?.setStyle(basemap ? getMapStyle(MAP_TILES_URL, theme) : getPlainStyle(theme));
  }, [theme, ready, basemap]);

  // Raised cells are only visible from an angle.
  useEffect(() => {
    if (ready) mapRef.current?.easeTo({ pitch: is3D ? 45 : 0, duration: 0 });
  }, [is3D, ready]);

  const save = async () => {
    if (!mapRef.current) return;
    setSaving(true);
    setSaveError(undefined);
    try {
      await saveSnapshot(mapRef.current, overlayRef.current);
    } catch (error) {
      setSaveError(error instanceof Error && error.message ? error.message : 'The request failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {/* The library's stylesheet forces `position: relative` on its container, so the wrapper positions it. */}
      <div className="absolute inset-0">
        <div ref={container} className="h-full w-full" data-testid="map-canvas" />
      </div>
      {basemap === false && (
        <p role="status" className="absolute top-2 right-14 left-2 z-10 rounded-md border bg-card px-3 py-1.5 text-xs text-muted-foreground sm:top-3 sm:right-auto sm:left-1/2 sm:-translate-x-1/2">
          No street map tiles are installed on this server. Incidents are plotted on a blank background.
        </p>
      )}
      {saveError && (
        <p role="alert" className="absolute top-14 right-14 left-2 z-20 rounded-md border border-destructive bg-card px-3 py-1.5 text-xs text-destructive sm:right-auto sm:left-1/2 sm:-translate-x-1/2">
          The snapshot was not saved: {saveError}
        </p>
      )}
      <div className="pointer-events-none absolute top-0 bottom-0 left-0 z-10 flex items-start">
        <div className="pointer-events-auto m-2 mt-20 max-h-[calc(100%-6rem)] overflow-y-auto sm:mt-14 sm:max-h-[calc(100%-4.5rem)]">
          <LayerManager
            layers={LAYERS.map((layer) => ({ ...layer, visible: visibility[layer.id], opacity: opacity[layer.id] }))}
            legendItems={zones.length > 0 ? colorRamp.legendItems.map((item) => ({ label: item.label, color: item.colorHex })) : []}
            onToggle={(id) => setVisibility((before) => ({ ...before, [id]: !before[id] }))}
            onOpacityChange={(id, value) => setOpacity((before) => ({ ...before, [id]: value }))}
          />
        </div>
      </div>
      {/* Beside the panel; on a phone the panel comes from below and the tools stay where they are. */}
      <div data-testid="map-tools" className={cn('absolute top-0 right-0 z-10 m-2', panelOpen && 'sm:right-[360px]')}>
        <MapToolbar onExportSnapshot={() => void save()} isExporting={saving} coordinate={coordinate} theme={theme} onThemeChange={setTheme} on3DToggle={() => setIs3D((on) => !on)} is3D={is3D} />
      </div>
    </>
  );
}
