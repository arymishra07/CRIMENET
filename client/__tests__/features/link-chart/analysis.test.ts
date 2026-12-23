import { describe, expect, it } from 'vitest';
import { analyse } from '@/features/link-chart/analysis';

const node = (id: string, kind: 'person' | 'phone' | 'account', label = id) => ({ id, kind, label, detail: null, protected: false });
const link = (id: string, source: string, target: string, kind: string, amount = 0) => ({
    id,
    source,
    target,
    kind,
    label: kind,
    events: amount ? [{ at: '2026-12-01T00:00:00Z', amount, detail: null }] : [],
});

// Two tight groups of three joined by one person, plus an account that only passes money on.
const people = ['a', 'b', 'c', 'd', 'e', 'f', 'bridge'].map((id) => node(id, 'person'));
const nodes = [...people, node('acc-in', 'account'), node('acc-mid', 'account'), node('acc-out', 'account')];
const links = [
    link('1', 'a', 'b', 'call'),
    link('2', 'b', 'c', 'call'),
    link('3', 'a', 'c', 'call'),
    link('4', 'd', 'e', 'call'),
    link('5', 'e', 'f', 'call'),
    link('6', 'd', 'f', 'call'),
    link('7', 'c', 'bridge', 'call'),
    link('8', 'bridge', 'd', 'call'),
    link('9', 'acc-in', 'acc-mid', 'money', 1000),
    link('10', 'acc-mid', 'acc-out', 'money', 950),
];

describe('analyse', () => {
    const result = analyse(nodes as never, links as never);

    it('finds the two tight groups and leaves out pairs', () => {
        const sizes = result.groups.map((g) => g.members.length).sort();
        expect(sizes.length).toBeGreaterThanOrEqual(2);
        expect(sizes.every((n) => n >= 3)).toBe(true);
    });

    it('ranks the person who joins the groups before others with as many links', () => {
        const rank = result.metrics.get('bridge')!.rank;
        expect(rank).toBeLessThanOrEqual(3);
    });

    it('flags an account that passes money straight through', () => {
        expect(result.flags.some((f) => f.kind === 'pass-through' && f.nodeId === 'acc-mid')).toBe(true);
    });

    it('puts contacts that began just before the incident first, and explains them', () => {
        const contact = (target: string) => ({ kind: 'call' as const, source: 'a', target, firstAt: '2026-12-08T10:00:00Z', before: 2 });
        const { flags } = analyse(nodes as never, links as never, ['b', 'c', 'd', 'e', 'gone'].map(contact));
        expect(flags.slice(0, 4).map((f) => f.kind === 'new-contact')).toEqual([true, true, true, false]);
        expect(flags[0].title).toBe('a and b were first in touch just before the incident');
        expect(flags[0].detail).toContain('First call on 8 Dec 2026; 2 calls up to the incident.');
    });

    it('does not say that two people called each other when they only wrote', () => {
        const wrote = { ...link('1', 'a', 'b', 'call'), events: [{ at: '2026-12-08T10:00:00Z', sms: true }] };
        const { flags, stats } = analyse(nodes as never, [wrote] as never, [{ kind: 'call', source: 'a', target: 'b', firstAt: '2026-12-08T10:00:00Z', before: 2 }]);
        expect(stats.calls).toBe(0);
        expect(flags[0].detail).toContain('First call or message on 8 Dec 2026; 2 calls or messages up to the incident.');
    });

    it('adds up the money moved once', () => {
        expect(result.stats.moved).toBe(1950);
    });

    it('copes with an empty chart', () => {
        const empty = analyse([], []);
        expect(empty.groups).toHaveLength(0);
        expect(empty.stats.links).toBe(0);
    });
});
