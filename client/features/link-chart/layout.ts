/** Where each thing sits. ELK does the work; the chart only draws. */
import ELK from 'elkjs/lib/elk.bundled.js';
import { communities } from './analysis';

export type LayoutMode = 'web' | 'flow';
export type Positions = Record<string, { x: number; y: number }>;

export const NODE_WIDTH = 140;
export const NODE_HEIGHT = 130;

const OPTIONS: Record<LayoutMode, Record<string, string>> = {
    web: {
        'elk.algorithm': 'stress',
        'elk.stress.desiredEdgeLength': '210',
        'elk.separateConnectedComponents': 'true',
        // Unconnected groups are packed side by side, since a screen is wider than it is tall.
        'elk.aspectRatio': '1.7',
        'elk.spacing.nodeNode': '20',
        'elk.spacing.componentComponent': '30',
    },
    flow: {
        'elk.algorithm': 'layered',
        'elk.direction': 'RIGHT',
        'elk.layered.spacing.nodeNodeBetweenLayers': '110',
        'elk.spacing.nodeNode': '10',
    },
};

/**
 * ELK's web keeps the page busy for 2 seconds with 100 boxes and for 15 with 300, and lays the many
 * boxes around one busy number over each other. Past this many the rings below take over.
 */
const MOST_FOR_THE_WEB = 60;
/** Middle to middle. Nearer than this, names run into each other. */
const APART = 175;

interface Block { width: number; height: number; at: Array<[id: string, x: number, y: number]> }

/** The one with the most links in the middle and the others in rings around it, those it is linked to first. */
function ringsAround(members: string[], neighbours: Map<string, Set<string>>): Block {
    const links = (id: string) => neighbours.get(id)!.size;
    const [middle, ...rest] = [...members].sort((a, b) => links(b) - links(a));
    const near = neighbours.get(middle!)!;
    rest.sort((a, b) => Number(near.has(b)) - Number(near.has(a)));
    const at: Block['at'] = [[middle!, 0, 0]];
    let ring = 0;
    for (let i = 0; i < rest.length;) {
        ring++;
        const inRing = Math.min(rest.length - i, Math.floor(2 * Math.PI * ring));
        for (let k = 0; k < inRing; k++, i++) {
            const angle = (2 * Math.PI * k) / inRing;
            at.push([rest[i]!, Math.cos(angle) * ring * APART, Math.sin(angle) * ring * APART]);
        }
    }
    const size = 2 * ring * APART + APART;
    return { width: size, height: size, at };
}

/** Groups as rings, side by side in rows, the largest first; what has no line comes last, in rows of its own. */
export function rings(ids: string[], links: Array<{ source: string; target: string }>): Positions {
    const neighbours = new Map(ids.map((id) => [id, new Set<string>()]));
    for (const { source, target } of links) {
        if (source === target || !neighbours.has(source) || !neighbours.has(target)) continue;
        neighbours.get(source)!.add(target);
        neighbours.get(target)!.add(source);
    }
    const linked = ids.filter((id) => neighbours.get(id)!.size > 0);
    const groupOf = communities(linked, new Map(linked.map((id) => [id, [...neighbours.get(id)!]])));
    const groups = new Map<number, string[]>();
    for (const id of linked) groups.set(groupOf.get(id)!, [...(groups.get(groupOf.get(id)!) ?? []), id]);

    const blocks = [...groups.values()].map((members) => ringsAround(members, neighbours)).sort((a, b) => b.height - a.height);
    const alone = ids.filter((id) => neighbours.get(id)!.size === 0);
    const across = Math.max(1, Math.ceil(Math.sqrt(alone.length * 1.7)));
    if (alone.length > 0) {
        blocks.push({
            width: across * APART,
            height: Math.ceil(alone.length / across) * APART,
            at: alone.map((id, i) => [id, ((i % across) - (across - 1) / 2) * APART, (Math.floor(i / across) - (Math.ceil(alone.length / across) - 1) / 2) * APART]),
        });
    }
    // A screen is wider than it is tall.
    const rowWidth = Math.max(...blocks.map((b) => b.width), Math.sqrt(1.7 * blocks.reduce((sum, b) => sum + b.width * b.height, 0)));
    const positions: Positions = {};
    let [x, y, rowHeight] = [0, 0, 0];
    for (const block of blocks) {
        if (x > 0 && x + block.width > rowWidth) { x = 0; y += rowHeight; rowHeight = 0; }
        for (const [id, dx, dy] of block.at) positions[id] = { x: x + block.width / 2 + dx, y: y + block.height / 2 + dy };
        x += block.width;
        rowHeight = Math.max(rowHeight, block.height);
    }
    return positions;
}

/** Rows and columns, for when the arranging fails: every box and line is still there to be read. */
export function grid(ids: string[]): Positions {
    const columns = Math.ceil(Math.sqrt(ids.length * 1.7));
    return Object.fromEntries(ids.map((id, i) => [id, { x: (i % columns) * (NODE_WIDTH + 60), y: Math.floor(i / columns) * (NODE_HEIGHT + 40) }]));
}

export async function layout(ids: string[], links: Array<{ source: string; target: string }>, mode: LayoutMode): Promise<Positions> {
    if (mode === 'web' && ids.length > MOST_FOR_THE_WEB) return rings(ids, links);
    const graph = await new ELK().layout({
        id: 'root',
        layoutOptions: OPTIONS[mode],
        children: ids.map((id) => ({ id, width: NODE_WIDTH, height: NODE_HEIGHT })),
        edges: links.map((link, index) => ({ id: `e${index}`, sources: [link.source], targets: [link.target] })),
    });
    return Object.fromEntries((graph.children ?? []).map((child) => [child.id, { x: child.x ?? 0, y: child.y ?? 0 }]));
}
