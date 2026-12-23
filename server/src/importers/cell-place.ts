/** Cells of a call list: the area code inside a full cell number, and the place of the tower when the list names it. */
import { cleanCell, valueOrNull } from './cell-values.js';

export interface CellPlace {
  cellId: string;
  lac: string;
  mcc?: string;
  mnc?: string;
  lat?: number;
  lng?: number;
  address?: string;
}

/** Country, network, area and cell, as `405-54-12345-123456789`. Digits without a sign between them are not cut up: the network has two or three. */
const FULL = /^(\d{3})[-_:/ ](\d{2,3})[-_:/ ](\d{1,8})[-_:/ ](\d{1,12})$/;

/** The cell as the list writes it. `404-10--` names a network and no cell. */
export function cellOf(raw: string | undefined): string | null {
  const text = valueOrNull(raw);
  return text === null || /^\d{3}[-_:/ ]\d{2,3}[-_:/ ]*$/.test(text) ? null : text;
}

export const areaIn = (cell: string | null): string | null => FULL.exec(cell ?? '')?.[3] ?? null;

const DEGREES = String.raw`-?\d{1,3}(?:\.\d+)?`;
const PAIR = new RegExp(String.raw`^\(?\s*(${DEGREES})\s*[/,;|\s]\s*(${DEGREES})\s*\)?$`);

/** Latitude, then longitude, in one cell of the table. Zeros are what a list prints when it does not know. */
export function pairOf(raw: string | undefined): { lat: number; lng: number } | null {
  const [, first, second] = PAIR.exec(cleanCell(raw)) ?? [];
  return first === undefined ? null : onEarth(Number(first), Number(second));
}

function onEarth(lat: number, lng: number) {
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0) ? { lat, lng } : null;
}

const degrees = (raw: string | undefined) => (new RegExp(`^${DEGREES}$`).test(cleanCell(raw)) ? Number(cleanCell(raw)) : NaN);

/** What one row says about the cell a call began or ended in. Null: nothing beyond the number of the cell. */
export function placeIn(mapped: Record<string, string>, which: 'first' | 'last', cellId: string | null, lac: string | null): CellPlace | null {
  if (!cellId || !lac) return null;
  const apart = which === 'first' && mapped['firstCellLat'] && mapped['firstCellLng'] ? onEarth(degrees(mapped['firstCellLat']), degrees(mapped['firstCellLng'])) : null;
  const at = pairOf(mapped[`${which}CellPlace`]) ?? apart;
  const address = valueOrNull(mapped[`${which}CellAddress`]);
  if (!at && !address) return null;
  const [, mcc, mnc] = FULL.exec(cellId) ?? [];
  return { cellId, lac, ...(mcc && { mcc, mnc }), ...at, ...(address && { address: address.slice(0, 300) }) };
}

/** One place for each cell: the one most rows give. */
export function commonPlaces(places: Iterable<CellPlace>): CellPlace[] {
  const cells = new Map<string, Map<string, { place: CellPlace; rows: number }>>();
  for (const place of places) {
    const cell = `${place.cellId}|${place.lac}`;
    const said = `${place.lat}|${place.lng}|${place.address ?? ''}`;
    const known = cells.get(cell) ?? cells.set(cell, new Map()).get(cell)!;
    const seen = known.get(said);
    if (seen) seen.rows++;
    else known.set(said, { place, rows: 1 });
  }
  return [...cells.values()].map((known) => [...known.values()].sort((a, b) => b.rows - a.rows)[0]!.place);
}
