/** Builds the deck.gl layers from what the map draws, for use with MapboxOverlay. */
import { useMemo } from 'react';
import { HeatmapLayer } from '@deck.gl/aggregation-layers';
import { H3HexagonLayer } from '@deck.gl/geo-layers';
import { ScatterplotLayer } from '@deck.gl/layers';
import type { ColorRamp } from '../lib/color-ramp';
import type { MapSelection } from '../lib/panel-cases';
import type { CrimeZoneScore, MapIncident } from './use-map-data';

export type LayerId = 'h3-risk' | 'incidents' | 'heatmap';
export type LayerVisibility = Record<LayerId, boolean>;
export type LayerOpacity = Record<LayerId, number>;

interface UseMapLayersParams {
  zones: CrimeZoneScore[];
  incidents: MapIncident[];
  colorRamp: ColorRamp;
  visibility: LayerVisibility;
  opacity: LayerOpacity;
  is3D: boolean;
  onPick: (selection: MapSelection) => void;
}

export function useMapLayers({ zones, incidents, colorRamp, visibility, opacity, is3D, onPick }: UseMapLayersParams) {
  return useMemo(() => {
    const layers: (H3HexagonLayer<CrimeZoneScore> | ScatterplotLayer<MapIncident> | HeatmapLayer<MapIncident>)[] = [];

    if (visibility['h3-risk'] && zones.length > 0) {
      layers.push(
        new H3HexagonLayer<CrimeZoneScore>({
          id: 'h3-risk',
          data: zones,
          pickable: true,
          wireframe: false,
          filled: true,
          extruded: is3D,
          elevationScale: is3D ? 5000 : 0,
          getHexagon: (d) => d.h3Index,
          getFillColor: (d) => {
            const [r, g, b, a] = colorRamp.getColor(d.riskScore);
            return [r, g, b, Math.round(a * opacity['h3-risk'])];
          },
          getElevation: (d) => (is3D ? d.riskScore * 10000 : 0),
          updateTriggers: { getFillColor: [colorRamp.breaks, opacity['h3-risk']], getElevation: [is3D] },
          onClick: ({ object }) => { if (object) onPick({ kind: 'cell', h3Index: object.h3Index }); },
        }),
      );
    }

    if (visibility.incidents && incidents.length > 0) {
      layers.push(
        new ScatterplotLayer<MapIncident>({
          id: 'incidents',
          data: incidents,
          pickable: true,
          stroked: true,
          filled: true,
          radiusMinPixels: 4,
          radiusMaxPixels: 12,
          getPosition: (d) => [d.lng, d.lat, 0],
          getRadius: 50,
          getFillColor: [249, 115, 22, Math.round(255 * opacity.incidents)],
          getLineColor: [180, 70, 10, 180],
          lineWidthMinPixels: 1,
          onClick: ({ object }) => { if (object) onPick({ kind: 'point', lat: object.lat, lng: object.lng }); },
          updateTriggers: { getFillColor: [opacity.incidents] },
        }),
      );
    }

    if (visibility.heatmap && incidents.length > 0) {
      layers.push(
        new HeatmapLayer<MapIncident>({
          id: 'heatmap',
          data: incidents,
          pickable: false,
          getPosition: (d) => [d.lng, d.lat],
          getWeight: () => 1,
          radiusPixels: 40,
          intensity: opacity.heatmap,
          threshold: 0.1,
        }),
      );
    }

    return layers;
  }, [zones, incidents, colorRamp, visibility, opacity, is3D, onPick]);
}
