// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { layout } from '@/features/link-chart/layout';

const link = (source: string, target: string) => ({ source, target });
/** Two busy numbers with their contacts, some pairs, and some that nobody called. */
const ids = Array.from({ length: 300 }, (_, i) => `p${i}`);
const links = [
  ...Array.from({ length: 200 }, (_, i) => link(`p${i % 2}`, `p${i + 2}`)),
  ...Array.from({ length: 20 }, (_, i) => link(`p${210 + i * 2}`, `p${211 + i * 2}`)),
];

describe('arranging a large chart', () => {
  it('gives each of 300 boxes a place of its own, without keeping the page busy', async () => {
    const started = performance.now();
    const places = Object.values(await layout(ids, links, 'web'));
    expect(performance.now() - started).toBeLessThan(1500);
    expect(places).toHaveLength(300);
    for (let i = 0; i < places.length; i++) {
      for (let k = i + 1; k < places.length; k++) {
        expect(Math.hypot(places[i]!.x - places[k]!.x, places[i]!.y - places[k]!.y)).toBeGreaterThan(165);
      }
    }
  });

  it('puts a busy number in the middle of its contacts', async () => {
    const places = await layout(ids, links, 'web');
    const contacts = links.filter((l) => l.source === 'p0').map((l) => places[l.target]!);
    const middle = { x: contacts.reduce((sum, c) => sum + c.x, 0) / contacts.length, y: contacts.reduce((sum, c) => sum + c.y, 0) / contacts.length };
    expect(Math.hypot(places.p0!.x - middle.x, places.p0!.y - middle.y)).toBeLessThan(175);
  });
});
