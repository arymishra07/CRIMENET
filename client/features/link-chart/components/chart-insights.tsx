'use client';

import { ArrowLeftRight, CalendarClock, GitBranch, Network } from 'lucide-react';
import type { Analysis, Flag } from '../analysis';
import { count, some } from '@/lib/ist';
import { groupColour } from '../look';
import { NODE_KINDS, type ChartNode } from '../types';
import { NODE_ICONS } from './entity-node';
import { compactRupees } from '../model';

const FLAG_LOOK: Record<Flag['kind'], { icon: React.ComponentType<{ className?: string }>; name: string }> = {
    'new-contact': { icon: CalendarClock, name: 'New contact' },
    'pass-through': { icon: ArrowLeftRight, name: 'Money in and out' },
    bridge: { icon: GitBranch, name: 'Between groups' },
    hub: { icon: Network, name: 'Many links' },
    shared: { icon: Network, name: 'Shared' },
};

const LISTED = 6;

/** A list that was cut says so. */
const Rest = ({ all }: { all: number }) => (all > LISTED ? <p className="mt-1.5 text-xs text-muted-foreground">The first {LISTED} of {count(all)} are listed.</p> : null);

function Tile({ value, label }: { value: string; label: string }) {
    return (
        <div className="rounded-lg border bg-background px-3 py-2">
            <div className="text-lg font-semibold leading-6 tabular-nums">{value}</div>
            <div className="text-[11px] text-muted-foreground">{label}</div>
        </div>
    );
}

/** What the chart says about the whole case, shown while nothing on it is picked. */
export function ChartInsights({ nodes, analysis, onFocus, onShowGroup }: {
    nodes: ChartNode[];
    analysis: Analysis;
    onFocus: (id: string) => void;
    onShowGroup: (members: string[]) => void;
}) {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const { stats } = analysis;
    const key = analysis.ranked.slice(0, 5).map((id) => byId.get(id)!).filter(Boolean);

    return (
        <div className="space-y-5">
            <section aria-label="Case at a glance">
                <h3 className="mb-2 text-sm font-semibold">At a glance</h3>
                <div className="grid grid-cols-3 gap-2">
                    <Tile value={count(stats.people)} label="People" />
                    <Tile value={count(stats.phones)} label="Phones" />
                    <Tile value={count(stats.accounts)} label="Accounts" />
                    <Tile value={count(stats.groups)} label="Groups" />
                    <Tile value={count(stats.calls)} label="Calls" />
                    <Tile value={stats.moved > 0 ? compactRupees.format(stats.moved) : '0'} label="Money moved" />
                </div>
            </section>

            {analysis.groups.length > 0 && (
                <section aria-label="Groups">
                    <h3 className="mb-2 text-sm font-semibold">Groups found</h3>
                    <ul className="space-y-1.5">
                        {analysis.groups.slice(0, LISTED).map((group) => {
                            const leader = byId.get(group.leader);
                            const kinds = new Map<string, number>();
                            for (const id of group.members) {
                                const kind = byId.get(id)?.kind;
                                if (kind) kinds.set(NODE_KINDS[kind], (kinds.get(NODE_KINDS[kind]) ?? 0) + 1);
                            }
                            return (
                                <li key={group.index}>
                                    <button type="button" onClick={() => onShowGroup(group.members)} className="flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left hover:bg-muted">
                                        <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: groupColour(group.index) }} />
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm font-medium">Around {leader?.label ?? 'one box'}</span>
                                            <span className="block truncate text-[11px] text-muted-foreground">
                                                {[...kinds].map(([name, n]) => some(n, name.toLowerCase())).join(', ')}
                                            </span>
                                        </span>
                                        <span className="text-xs text-muted-foreground">Show</span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                    <Rest all={analysis.groups.length} />
                </section>
            )}

            <section aria-label="Worth a look">
                <h3 className="mb-2 text-sm font-semibold">Worth a look</h3>
                {analysis.flags.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nothing on this chart stands out yet.</p>
                ) : (
                    <ul className="space-y-1.5">
                        {analysis.flags.slice(0, LISTED).map((flag) => {
                            const look = FLAG_LOOK[flag.kind];
                            const Icon = look.icon;
                            return (
                                <li key={`${flag.kind}:${flag.nodeId}:${flag.title}`}>
                                    <button type="button" onClick={() => onFocus(flag.nodeId)} className="w-full rounded-lg border px-2.5 py-2 text-left hover:bg-muted">
                                        <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">
                                            <Icon className="h-3 w-3" /> {look.name}
                                        </span>
                                        <span className="block text-sm font-medium">{flag.title}</span>
                                        <span className="block text-xs text-muted-foreground">{flag.detail}</span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
                <Rest all={analysis.flags.length} />
            </section>

            {key.length > 0 && (
                <section aria-label="Most links in these files">
                    <h3 className="text-sm font-semibold">Most links in these files</h3>
                    <p className="mb-2 text-xs text-muted-foreground">How many others each one is linked to. A shop or a taxi stand has many too.</p>
                    <ul className="space-y-1.5">
                        {key.map((node) => {
                            const Icon = NODE_ICONS[node.kind];
                            const owner = analysis.owners.get(node.id);
                            return (
                                <li key={node.id}>
                                    <button type="button" onClick={() => onFocus(node.id)} className="flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left hover:bg-muted">
                                        <Icon className="size-4 shrink-0" />
                                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                                            {owner ?? node.label}
                                            {owner && <span className="ml-1.5 font-normal text-muted-foreground">{node.label}</span>}
                                        </span>
                                        <span className="text-xs tabular-nums text-muted-foreground">{some(analysis.metrics.get(node.id)!.degree, 'link')}</span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            )}
        </div>
    );
}
