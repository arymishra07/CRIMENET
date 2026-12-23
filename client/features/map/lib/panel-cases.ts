/** Which cases the side panel lists for what was picked on the map. */
import { cellToLatLng, getResolution, latLngToCell } from 'h3-js';
import type { MapIncident } from '../hooks/use-map-data';

export type MapSelection = { kind: 'point'; lat: number; lng: number } | { kind: 'cell'; h3Index: string };

/**
 * A point lists every case recorded at that spot, since only the top dot can be clicked.
 * A cell lists the incidents drawn inside it.
 */
export function panelCases(selection: MapSelection | null, incidents: MapIncident[]): MapIncident[] {
  if (!selection) return [];
  return selection.kind === 'point'
    ? incidents.filter((i) => i.lat === selection.lat && i.lng === selection.lng)
    : incidents.filter((i) => latLngToCell(i.lat, i.lng, getResolution(selection.h3Index)) === selection.h3Index);
}

/** 28.70410° N, 77.10250° E */
export const placeName = (lat: number, lng: number) => `${Math.abs(lat).toFixed(5)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lng).toFixed(5)}° ${lng < 0 ? 'W' : 'E'}`;

/** The middle of what was picked. A cell is named by its place; its number in the grid tells an officer nothing. */
export function placeOf(selection: MapSelection): string {
  if (selection.kind === 'point') return placeName(selection.lat, selection.lng);
  const [lat, lng] = cellToLatLng(selection.h3Index);
  return `Around ${placeName(lat, lng)}`;
}
