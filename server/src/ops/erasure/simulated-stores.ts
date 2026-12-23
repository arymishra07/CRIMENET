/**
 * Stand-ins for the database, the file store, the graph and the vectors in a rehearsal. They hold made-up amounts in
 * memory and know neither the case nor any key, id or address, so there is nothing real they could reach.
 * There is no other implementation, and the rehearsal refuses one that is not marked as simulated.
 */
import type { PlaceId, Store } from './places.js';

export interface Stores {
  readonly simulated: true;
  /** How many would be removed. */
  remove(place: PlaceId): Promise<number>;
  /** A second reading: how many are left. */
  left(place: PlaceId): Promise<number>;
}

export interface Amount { place: PlaceId; store: Store; amount: number }

export class SimulatedOutage extends Error {}

export function simulatedStores(amounts: readonly Amount[], away: readonly Store[] = []): Stores {
  const held = new Map(amounts.map((entry) => [entry.place, { ...entry }]));
  const at = (place: PlaceId) => {
    const entry = held.get(place);
    if (!entry || away.includes(entry.store)) throw new SimulatedOutage('This simulated store does not answer');
    return entry;
  };
  return {
    simulated: true,
    remove: async (place) => {
      const entry = at(place);
      const { amount } = entry;
      entry.amount = 0;
      return amount;
    },
    left: async (place) => at(place).amount,
  };
}
