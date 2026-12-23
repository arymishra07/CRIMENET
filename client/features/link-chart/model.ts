/** What the chart shows for the chosen view. Pure functions over the server's data. */
import type { CaseChartData, ChartLink, ChartNode, LinkKind, NodeKind } from './types';

export interface ViewOptions {
    hiddenNodes: ReadonlySet<NodeKind>;
    hiddenLinks: ReadonlySet<LinkKind>;
    confirmedOnly: boolean;
    /** Inclusive, in epoch milliseconds; null leaves that side open. */
    from: number | null;
    to: number | null;
    /** Show only these and whatever they touch; null shows everything. */
    around: ReadonlySet<string> | null;
}

export const EVERYTHING: ViewOptions = {
    hiddenNodes: new Set(),
    hiddenLinks: new Set(),
    confirmedOnly: false,
    from: null,
    to: null,
    around: null,
};

export interface ChartView {
    nodes: ChartNode[];
    links: ChartLink[];
}

export function visibleChart(chart: ChartView, options: ViewOptions): ChartView {
    const { hiddenNodes, hiddenLinks, confirmedOnly, from, to, around } = options;
    let nodes = chart.nodes.filter((node) => !hiddenNodes.has(node.kind));
    let ids = new Set(nodes.map((node) => node.id));
    const links: ChartLink[] = [];
    for (const link of chart.links) {
        if (hiddenLinks.has(link.kind) || !ids.has(link.source) || !ids.has(link.target)) continue;
        if (confirmedOnly && (!link.confirmed || link.kind === 'predicted')) continue;
        if (link.events.length === 0 || (from === null && to === null)) {
            links.push(link);
            continue;
        }
        const events = link.events.filter((event) => {
            const at = Date.parse(event.at);
            return (from === null || at >= from) && (to === null || at <= to);
        });
        if (events.length > 0) links.push({ ...link, events });
    }
    if (!around) return { nodes, links };

    const near = new Set(around);
    for (const link of links) {
        if (around.has(link.source)) near.add(link.target);
        if (around.has(link.target)) near.add(link.source);
    }
    nodes = nodes.filter((node) => near.has(node.id));
    ids = new Set(nodes.map((node) => node.id));
    return { nodes, links: links.filter((link) => ids.has(link.source) && ids.has(link.target)) };
}

/** More boxes than this cannot be told apart, and arranging them stops the page. */
export const MOST_BOXES = 300;

/**
 * The boxes with the most links, for a chart that is too large to draw whole. What the officer picked
 * or looked for is always among them.
 */
export function mostConnected(view: ChartView, keep: ReadonlySet<string>, most = MOST_BOXES): ChartView {
    if (view.nodes.length <= most) return view;
    const degree = new Map<string, number>();
    for (const link of view.links) {
        degree.set(link.source, (degree.get(link.source) ?? 0) + 1);
        degree.set(link.target, (degree.get(link.target) ?? 0) + 1);
    }
    const rank = (node: ChartNode) => (keep.has(node.id) ? Infinity : (degree.get(node.id) ?? 0));
    const ids = new Set([...view.nodes].sort((a, b) => (rank(b) > rank(a) ? 1 : rank(b) < rank(a) ? -1 : 0)).slice(0, most).map((node) => node.id));
    return {
        nodes: view.nodes.filter((node) => ids.has(node.id)),
        links: view.links.filter((link) => ids.has(link.source) && ids.has(link.target)),
    };
}

export interface Path {
    nodes: string[];
    links: string[];
}

/** The fewest steps between two things, whichever way each line points. */
export function shortestPath(links: ChartLink[], from: string, to: string): Path | null {
    if (from === to) return { nodes: [from], links: [] };
    const next = new Map<string, Array<{ node: string; link: string }>>();
    const join = (a: string, b: string, link: string) => {
        const steps = next.get(a);
        if (steps) steps.push({ node: b, link });
        else next.set(a, [{ node: b, link }]);
    };
    for (const link of links) {
        join(link.source, link.target, link.id);
        join(link.target, link.source, link.id);
    }
    const came = new Map<string, { node: string; link: string } | null>([[from, null]]);
    const queue = [from];
    for (const here of queue) {
        for (const step of next.get(here) ?? []) {
            if (came.has(step.node)) continue;
            came.set(step.node, { node: here, link: step.link });
            if (step.node === to) {
                const path: Path = { nodes: [to], links: [] };
                for (let back = came.get(to); back; back = came.get(back.node)) {
                    path.nodes.unshift(back.node);
                    path.links.unshift(back.link);
                }
                return path;
            }
            queue.push(step.node);
        }
    }
    return null;
}

export const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
/** ₹34.2L rather than ₹34,22,299, for tiles with little room. */
export const compactRupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1 });
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The words written on a line. Counts and totals follow the records currently in view. */
export function linkLabel(link: ChartLink): string {
    const count = link.events.length;
    switch (link.kind) {
        case 'call': {
            const messages = link.events.filter((event) => event.sms).length;
            const calls = plural(count - messages, 'call');
            if (messages === 0) return calls;
            return count === messages ? plural(messages, 'message') : `${calls}, ${plural(messages, 'message')}`;
        }
        case 'money':
            return `${rupees.format(link.events.reduce((sum, event) => sum + (event.amount ?? 0), 0))} in ${plural(count, 'transfer')}`;
        case 'owns':
            return link.confirmed ? 'owns' : 'may own';
        case 'association':
            return link.note ?? 'associated';
        case 'seen-with':
            return 'seen together';
        case 'seen-at':
            return 'seen at';
        case 'named-in':
            return 'named in';
        case 'file-link':
            return link.note ?? 'linked to';
        case 'predicted':
            return 'possible link';
    }
}

/** First and last recorded moment on the chart, or null when nothing is dated. */
export function timeSpan(data: Pick<CaseChartData, 'links'>): [number, number] | null {
    let first = Infinity;
    let last = -Infinity;
    for (const link of data.links) {
        for (const event of link.events) {
            const at = Date.parse(event.at);
            if (at < first) first = at;
            if (at > last) last = at;
        }
    }
    return first < last ? [first, last] : null;
}
