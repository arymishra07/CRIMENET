/**
 * What the chart itself can say about a case: what has the most links, which people and numbers belong
 * together, and which accounts or contacts are worth a look. Counts and facts only, never a score. Pure functions over the drawn chart, so
 * the answer is always the one the officer sees and needs no server job.
 */
import { istDay } from '@/lib/ist';
import type { ChartLink, ChartNode, NodeKind, NewContact } from './types';

export interface NodeMetrics {
    /** Distinct things this one is linked to, not counting files. */
    degree: number;
    /** 1 has the most links. Files are not ranked. */
    rank: number | null;
    /** Index into the group list, or -1 when the node is on its own. */
    group: number;
}

export interface Group {
    index: number;
    members: string[];
    /** The member with the most links, which names the group. */
    leader: string;
}

/** Room is left in the short list for the other kinds. */
const NEW_CONTACT_FLAGS = 3;

export type FlagKind = 'new-contact' | 'pass-through' | 'bridge' | 'hub' | 'shared';

export interface Flag {
    kind: FlagKind;
    nodeId: string;
    title: string;
    detail: string;
}

export interface Stats {
    people: number;
    phones: number;
    accounts: number;
    groups: number;
    links: number;
    /** Sum of every recorded transfer. */
    moved: number;
    calls: number;
}

export interface Analysis {
    metrics: Map<string, NodeMetrics>;
    groups: Group[];
    flags: Flag[];
    stats: Stats;
    /** Most links first. */
    ranked: string[];
    /** Who owns a phone, account or vehicle, by the owner's name, where a confirmed or claimed link says so. */
    owners: Map<string, string>;
    /** People with the most links first, counting those of the phones and accounts that are theirs. */
    people: { id: string; links: number }[];
}

/** Two boxes that only point at each other are a pair, not a group. */
const MIN_GROUP = 3;
const COUNTED_KINDS: ReadonlySet<NodeKind> = new Set(['person', 'phone', 'account', 'vehicle', 'location']);
const COUNTED_LINKS: ReadonlySet<ChartLink['kind']> = new Set(['call', 'money', 'owns', 'association', 'seen-with', 'seen-at']);

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

/**
 * How often each box lies on a shortest way between two others (Brandes). Boxes are numbers here and
 * the working lists are used again for each start: a case with thousands of numbers would otherwise
 * stop the page for many seconds.
 */
function between(ids: string[], neighbours: Map<string, string[]>): Map<string, number> {
    const n = ids.length;
    const index = new Map(ids.map((id, i) => [id, i]));
    const adj = ids.map((id) => neighbours.get(id)!.map((w) => index.get(w)!));
    const score = new Float64Array(n);
    const paths = new Float64Array(n);
    const delta = new Float64Array(n);
    const distance = new Int32Array(n);
    const queue = new Int32Array(n);
    for (let s = 0; s < n; s++) {
        paths.fill(0);
        delta.fill(0);
        distance.fill(-1);
        paths[s] = 1;
        distance[s] = 0;
        queue[0] = s;
        let end = 1;
        for (let head = 0; head < end; head++) {
            const v = queue[head]!;
            for (const w of adj[v]!) {
                if (distance[w]! < 0) { distance[w] = distance[v]! + 1; queue[end++] = w; }
                if (distance[w] === distance[v]! + 1) paths[w]! += paths[v]!;
            }
        }
        for (let i = end - 1; i > 0; i--) {
            const w = queue[i]!;
            for (const v of adj[w]!) {
                if (distance[v] === distance[w]! - 1) delta[v]! += (paths[v]! / paths[w]!) * (1 + delta[w]!);
            }
            score[w]! += delta[w]!;
        }
    }
    // Each pair was counted from both ends.
    return new Map(ids.map((id, i) => [id, score[i]! / 2]));
}

/**
 * Louvain: nodes move to the neighbouring group that raises modularity most, then each group
 * becomes one node and the step repeats. Order is fixed, so the same chart always splits the same way.
 */
export function communities(ids: string[], neighbours: Map<string, string[]>): Map<string, number> {
    const index = new Map(ids.map((id, i) => [id, i]));
    let adj: Map<number, number>[] = ids.map(() => new Map());
    for (const id of ids) {
        for (const w of neighbours.get(id) ?? []) adj[index.get(id)!]!.set(index.get(w)!, 1);
    }
    let membership = ids.map((_, i) => i);
    for (let level = 0; level < 8; level++) {
        const size = adj.length;
        const degree = adj.map((row) => [...row.values()].reduce((sum, w) => sum + w, 0));
        const total2 = degree.reduce((sum, k) => sum + k, 0);
        if (total2 === 0) break;
        const group = adj.map((_, i) => i);
        const groupDegree = [...degree];
        let moved = false;
        for (let pass = 0; pass < 20; pass++) {
            let changed = false;
            for (let i = 0; i < size; i++) {
                const here = group[i]!;
                const toGroup = new Map<number, number>();
                for (const [j, w] of adj[i]!) if (j !== i) toGroup.set(group[j]!, (toGroup.get(group[j]!) ?? 0) + w);
                groupDegree[here]! -= degree[i]!;
                let best = here;
                let bestGain = (toGroup.get(here) ?? 0) - (groupDegree[here]! * degree[i]!) / total2;
                for (const [candidate, w] of [...toGroup].sort((a, b) => a[0] - b[0])) {
                    const gain = w - (groupDegree[candidate]! * degree[i]!) / total2;
                    if (gain > bestGain + 1e-12) { best = candidate; bestGain = gain; }
                }
                groupDegree[best]! += degree[i]!;
                if (best !== here) { group[i] = best; changed = true; moved = true; }
            }
            if (!changed) break;
        }
        if (!moved) break;
        const renumber = new Map<number, number>();
        for (const g of group) if (!renumber.has(g)) renumber.set(g, renumber.size);
        const next: Map<number, number>[] = Array.from({ length: renumber.size }, () => new Map());
        for (let i = 0; i < size; i++) {
            const a = renumber.get(group[i]!)!;
            for (const [j, w] of adj[i]!) {
                const b = renumber.get(group[j]!)!;
                next[a]!.set(b, (next[a]!.get(b) ?? 0) + w);
            }
        }
        membership = membership.map((g) => renumber.get(group[g]!)!);
        adj = next;
    }
    return new Map(ids.map((id, i) => [id, membership[i]!]));
}

export function analyse(nodes: ChartNode[], links: ChartLink[], newContacts: NewContact[] = []): Analysis {
    const counted = nodes.filter((n) => COUNTED_KINDS.has(n.kind));
    const ids = counted.map((n) => n.id);
    const known = new Set(ids);
    const drawn = links.filter((l) => COUNTED_LINKS.has(l.kind) && known.has(l.source) && known.has(l.target) && l.source !== l.target);

    const linked = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
    for (const link of drawn) {
        linked.get(link.source)!.add(link.target);
        linked.get(link.target)!.add(link.source);
    }
    const neighbours = new Map<string, string[]>([...linked].map(([id, others]) => [id, [...others]]));

    const onTheWay = between(ids, neighbours);
    const topBetween = [...onTheWay.values()].reduce((most, value) => Math.max(most, value), 1e-9);

    const labels = communities(ids, neighbours);
    const bySize = new Map<number, string[]>();
    for (const id of ids) {
        const group = labels.get(id)!;
        if (!bySize.has(group)) bySize.set(group, []);
        bySize.get(group)!.push(id);
    }

    // Of two with as many links, the one that joins others comes first.
    const ranked = [...ids].sort((a, b) => neighbours.get(b)!.length - neighbours.get(a)!.length || onTheWay.get(b)! - onTheWay.get(a)!);
    const rankOf = new Map(ranked.map((id, index) => [id, index + 1]));
    const kindOf = new Map(nodes.map((n) => [n.id, n.kind]));

    const groupMembers = [...bySize.values()].filter((members) => members.length >= MIN_GROUP).sort((a, b) => b.length - a.length);
    const groupOf = new Map<string, number>();
    const groups: Group[] = groupMembers.map((members, index) => {
        for (const id of members) groupOf.set(id, index);
        // A group is named after its person with the most links; only if it has none does a phone or account stand in.
        const byRank = [...members].sort((a, b) => rankOf.get(a)! - rankOf.get(b)!);
        const leader = byRank.find((id) => kindOf.get(id) === 'person') ?? byRank[0]!;
        return { index, members, leader };
    });

    const metrics = new Map<string, NodeMetrics>();
    for (const node of nodes) {
        if (!known.has(node.id)) {
            metrics.set(node.id, { degree: 0, rank: null, group: -1 });
            continue;
        }
        metrics.set(node.id, {
            degree: neighbours.get(node.id)!.length,
            rank: rankOf.get(node.id)!,
            group: groupOf.get(node.id) ?? -1,
        });
    }

    // Money in and out of every account, and every phone's callers.
    const flow = new Map<string, { in: number; out: number }>();
    let moved = 0;
    let calls = 0;
    for (const link of drawn) {
        if (link.kind === 'money') {
            const amount = link.events.reduce((sum, event) => sum + (event.amount ?? 0), 0);
            moved += amount;
            const from = flow.get(link.source) ?? { in: 0, out: 0 };
            const to = flow.get(link.target) ?? { in: 0, out: 0 };
            from.out += amount;
            to.in += amount;
            flow.set(link.source, from);
            flow.set(link.target, to);
        }
        if (link.kind === 'call') calls += link.events.length === 0 ? 1 : link.events.filter((event) => !event.sms).length;
    }

    const label = new Map(nodes.map((n) => [n.id, n.label]));
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const owners = new Map<string, string>();
    const assets = new Map<string, string[]>();
    for (const link of links) {
        if (link.kind !== 'owns') continue;
        const from = byId.get(link.source);
        const owner = from?.kind === 'person' ? from : undefined;
        if (owner && !owners.has(link.target)) owners.set(link.target, owner.label);
        if (owner) assets.set(owner.id, [...(assets.get(owner.id) ?? []), link.target]);
    }
    // The calls and transfers of a person happen on the phones and accounts they hold.
    const people = nodes
        .filter((n) => n.kind === 'person' && known.has(n.id))
        .map((n) => {
            const own = [n.id, ...(assets.get(n.id) ?? [])];
            return {
                id: n.id,
                links: own.reduce((sum, id) => sum + (neighbours.get(id)?.length ?? 0), 0) - (assets.get(n.id)?.length ?? 0),
            };
        })
        .sort((a, b) => b.links - a.links);
    const flags: Flag[] = [];
    const averageDegree = ids.length > 0 ? [...neighbours.values()].reduce((sum, list) => sum + list.length, 0) / ids.length : 0;
    for (const node of counted) {
        const m = metrics.get(node.id)!;
        const money = flow.get(node.id);
        if (node.kind === 'account' && money && money.in > 0 && money.out > 0) {
            const balance = Math.min(money.in, money.out) / Math.max(money.in, money.out);
            if (balance >= 0.7) {
                flags.push({
                    kind: 'pass-through',
                    nodeId: node.id,
                    title: `${owners.get(node.id) ? `${owners.get(node.id)}'s account ` : ''}${label.get(node.id)}: ${inr.format(money.in)} in, ${inr.format(money.out)} out`,
                    detail: 'Nearly as much went out as came in. Look at the days in between: the account of a shop can look like this too.',
                });
            }
        }
        const touched = new Set((neighbours.get(node.id) ?? []).map((w) => groupOf.get(w)).filter((g): g is number => g !== undefined));
        if (onTheWay.get(node.id)! / topBetween >= 0.5 && touched.size >= 2) {
            flags.push({
                kind: 'bridge',
                nodeId: node.id,
                title: `${label.get(node.id)} connects ${touched.size} groups`,
                detail: 'Many of the shortest ways between those groups go through this one on this chart.',
            });
        } else if (m.degree >= Math.max(4, Math.round(averageDegree * 2)) && node.kind !== 'location') {
            flags.push({
                kind: 'hub',
                nodeId: node.id,
                title: `${label.get(node.id)} is linked to ${m.degree} others`,
                detail: `The average on this chart is ${averageDegree.toFixed(1)}.`,
            });
        }
    }
    for (const contact of newContacts.filter((c) => label.has(c.source) && label.has(c.target)).slice(0, NEW_CONTACT_FLAGS)) {
        const name = (id: string) => (owners.get(id) ? `${owners.get(id)} (${label.get(id)})` : label.get(id));
        const wrote = links.some((l) => l.kind === 'call' && [l.source, l.target].every((id) => id === contact.source || id === contact.target) && l.events.some((event) => event.sms));
        const [one, many] = contact.kind !== 'call' ? ['transfer', 'transfers'] : wrote ? ['call or message', 'calls or messages'] : ['call', 'calls'];
        flags.push({
            kind: 'new-contact',
            nodeId: contact.source,
            title: `${name(contact.source)} and ${name(contact.target)} were first in touch just before the incident`,
            detail: `First ${one} on ${istDay(contact.firstAt)}; ${contact.before} ${contact.before === 1 ? one : many} up to the incident. No earlier ${one} between them is in the files.`,
        });
    }
    const order: Record<FlagKind, number> = { 'new-contact': 0, 'pass-through': 1, bridge: 2, hub: 3, shared: 4 };
    flags.sort((a, b) => order[a.kind] - order[b.kind]);

    const count = (kind: NodeKind) => counted.filter((n) => n.kind === kind).length;
    return {
        metrics,
        groups,
        flags,
        ranked,
        owners,
        people,
        stats: { people: count('person'), phones: count('phone'), accounts: count('account'), groups: groups.length, links: drawn.length, moved, calls },
    };
}
