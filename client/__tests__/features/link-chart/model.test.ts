import { describe, expect, it } from 'vitest';
import { layout } from '@/features/link-chart/layout';
import { EVERYTHING, linkLabel, shortestPath, timeSpan, visibleChart } from '@/features/link-chart/model';
import { lineStyle, type ChartLink, type ChartNode, type LinkKind } from '@/features/link-chart/types';

const node = (id: string, kind: ChartNode['kind'] = 'phone'): ChartNode => ({ id, kind, label: id, detail: null, protected: false });
const at = (day: number) => new Date(Date.UTC(2026, 0, day)).toISOString();
const link = (id: string, source: string, target: string, kind: LinkKind = 'call', days: number[] = [], confirmed = true): ChartLink => ({
    id, source, target, kind, confirmed, note: null, evidenceIds: [],
    events: days.map((day) => ({ at: at(day), evidenceId: null, amount: 1000 })),
});

const nodes = [node('a'), node('b'), node('c'), node('d'), node('p', 'person')];
const links = [
    link('ab', 'a', 'b', 'call', [1, 20]),
    link('cb', 'c', 'b', 'money', [10]),
    link('pa', 'p', 'a', 'owns', [], false),
];
const ids = (list: Array<{ id: string }>) => list.map((item) => item.id).sort();

describe('the link chart view', () => {
    it('hides a kind of thing together with its lines', () => {
        const view = visibleChart({ nodes, links }, { ...EVERYTHING, hiddenNodes: new Set(['person']) });
        expect(ids(view.nodes)).toEqual(['a', 'b', 'c', 'd']);
        expect(ids(view.links)).toEqual(['ab', 'cb']);
    });

    it('keeps only the records inside the dates, and undated lines', () => {
        const view = visibleChart({ nodes, links }, { ...EVERYTHING, from: Date.parse(at(5)), to: Date.parse(at(15)) });
        expect(ids(view.links)).toEqual(['cb', 'pa']);
        const later = visibleChart({ nodes, links }, { ...EVERYTHING, from: Date.parse(at(15)) });
        expect(later.links.find((l) => l.id === 'ab')!.events).toHaveLength(1);
    });

    it('drops unconfirmed claims when only recorded lines are wanted', () => {
        expect(ids(visibleChart({ nodes, links }, { ...EVERYTHING, confirmedOnly: true }).links)).toEqual(['ab', 'cb']);
    });

    it('shows one thing with its neighbours', () => {
        const view = visibleChart({ nodes, links }, { ...EVERYTHING, around: new Set(['a']) });
        expect(ids(view.nodes)).toEqual(['a', 'b', 'p']);
    });

    it('finds the fewest steps whichever way the lines point', () => {
        expect(shortestPath(links, 'p', 'c')).toEqual({ nodes: ['p', 'a', 'b', 'c'], links: ['pa', 'ab', 'cb'] });
        expect(shortestPath(links, 'a', 'd')).toBeNull();
    });

    it('writes totals on the line and marks a claim as unconfirmed', () => {
        expect(linkLabel(links[0])).toBe('2 calls');
        const written = (...sms: boolean[]) => linkLabel({ ...links[0], events: sms.map((each) => ({ at: at(1), evidenceId: null, sms: each })) });
        expect(written(true, true)).toBe('2 messages');
        expect(written(false, true, true)).toBe('1 call, 2 messages');
        expect(linkLabel(link('m', 'a', 'b', 'money', [1, 2]))).toBe('₹2,000 in 2 transfers');
        expect(linkLabel(links[2])).toBe('may own');
        expect(lineStyle(links[2]).dash).toBeDefined();
        expect(lineStyle(links[0]).dash).toBeUndefined();
    });

    it('knows the dates the records cover', () => {
        expect(timeSpan({ links })).toEqual([Date.parse(at(1)), Date.parse(at(20))]);
        expect(timeSpan({ links: [links[2]] })).toBeNull();
    });

    it('gives every box its own place', async () => {
        for (const mode of ['web', 'flow'] as const) {
            const places = await layout(nodes.map((n) => n.id), links, mode);
            expect(new Set(Object.values(places).map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)).size).toBe(nodes.length);
        }
    });
});
