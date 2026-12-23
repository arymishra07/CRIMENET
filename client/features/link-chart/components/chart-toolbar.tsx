'use client';

import { useId, useState } from 'react';
import type { LayoutMode } from '../layout';
import type { ChartStyle, ColourBy } from '../look';
import type { ViewOptions } from '../model';
import { istTime } from '@/lib/ist';
import { cn } from '@/lib/utils';
import { LINK_KINDS, NODE_KINDS, type ChartLink, type ChartNode, type LinkKind, type NodeKind } from '../types';

const flip = <T,>(set: ReadonlySet<T>, value: T): Set<T> => {
    const next = new Set(set);
    if (!next.delete(value)) next.add(value);
    return next;
};

const chip = 'flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs aria-[pressed=false]:opacity-45';

function Stroke({ colour, dash }: { colour: string; dash?: string }) {
    return (
        <svg aria-hidden width="22" height="8" className="shrink-0 rounded-sm bg-canvas">
            <line x1="1" y1="4" x2="21" y2="4" strokeWidth="2.5" stroke={colour} strokeDasharray={dash ? '5 3' : undefined} />
        </svg>
    );
}

const LineSample = ({ name, colour, dash }: { name: string; colour: string; dash?: string }) => (
    <li className="flex items-center gap-1.5"><Stroke colour={colour} dash={dash} />{name}</li>
);

export function ChartToolbar({ nodes, links, options, onChange, mode, onMode, span, style, onStyle, onFind }: {
    nodes: ChartNode[];
    links: ChartLink[];
    options: ViewOptions;
    onChange: (next: ViewOptions) => void;
    mode: LayoutMode;
    onMode: (mode: LayoutMode) => void;
    span: [number, number] | null;
    style: ChartStyle;
    onStyle: (next: ChartStyle) => void;
    onFind: (nodeId: string) => void;
}) {
    const listId = useId();
    const [query, setQuery] = useState('');
    const [missed, setMissed] = useState(false);
    const [open, setOpen] = useState(false); // phones: the filters fold away so the chart gets the screen
    const nodeKinds = (Object.keys(NODE_KINDS) as NodeKind[]).filter((kind) => nodes.some((n) => n.kind === kind));
    const linkKinds = (Object.keys(LINK_KINDS) as LinkKind[]).filter((kind) => links.some((l) => l.kind === kind));

    const find = (event: React.FormEvent) => {
        event.preventDefault();
        const wanted = query.trim().toLowerCase();
        const found = wanted
            ? (nodes.find((n) => n.label.toLowerCase() === wanted) ?? nodes.find((n) => n.label.toLowerCase().includes(wanted)))
            : undefined;
        setMissed(!found);
        if (found) onFind(found.id);
    };

    return (
        <div className="space-y-2 border-b bg-card px-3 py-2">
            <div className="flex flex-wrap items-center gap-3">
                <form onSubmit={find} role="search" className="flex items-center gap-2">
                    <input
                        value={query}
                        onChange={(e) => { setQuery(e.target.value); setMissed(false); }}
                        list={listId}
                        placeholder="Find a name or number"
                        aria-label="Find on the chart"
                        className="h-8 w-56 rounded-md border bg-background px-2 text-sm"
                    />
                    <datalist id={listId}>{nodes.map((n) => <option key={n.id} value={n.label} />)}</datalist>
                    <button type="submit" className="h-8 rounded-md border px-3 text-sm hover:bg-muted">Find</button>
                    {missed && <span role="status" className="text-xs text-destructive">Not on this chart</span>}
                </form>
                <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`${listId}-filters`}
                    onClick={() => setOpen(!open)}
                    className="h-8 rounded-md border px-3 text-sm hover:bg-muted md:hidden"
                >
                    {open ? 'Hide filters' : 'Filters'}
                </button>
                <div id={`${listId}-filters`} className={cn(open ? 'flex' : 'hidden', 'w-full flex-wrap items-center gap-3 md:contents')}>
                <label className="flex items-center gap-1.5 text-sm">
                    <input
                        type="checkbox"
                        checked={options.confirmedOnly}
                        onChange={(e) => onChange({ ...options, confirmedOnly: e.target.checked })}
                    />
                    Recorded lines only
                </label>
                <div role="group" aria-label="Colour by" className="ml-auto flex items-center gap-1.5 text-sm">
                    <span className="text-muted-foreground">Colour by</span>
                    <span className="flex overflow-hidden rounded-md border">
                        {([['group', 'Group'], ['kind', 'Type']] as [ColourBy, string][]).map(([value, name]) => (
                            <button
                                key={value}
                                type="button"
                                aria-pressed={style.colourBy === value}
                                onClick={() => onStyle({ ...style, colourBy: value })}
                                className="h-8 px-2.5 text-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                            >
                                {name}
                            </button>
                        ))}
                    </span>
                </div>
                <label className="flex items-center gap-1.5 text-sm">
                    <input
                        type="checkbox"
                        checked={style.sizeByLinks}
                        onChange={(e) => onStyle({ ...style, sizeByLinks: e.target.checked })}
                    />
                    Bigger with more links
                </label>
                <label className="flex items-center gap-1.5 text-sm">
                    Arrange
                    <select value={mode} onChange={(e) => onMode(e.target.value as LayoutMode)} className="h-8 rounded-md border bg-background px-2 text-sm">
                        <option value="web">As a web</option>
                        <option value="flow">Left to right</option>
                    </select>
                </label>
                </div>
            </div>

            <ul aria-label="What the lines mean" className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
                <LineSample name="Recorded in a file" colour="#E6EAF3" />
                <LineSample name="Not confirmed: a person must look" colour={LINK_KINDS.predicted.colour} dash={LINK_KINDS.predicted.dash} />
            </ul>

            <div className={cn(open ? 'flex' : 'hidden', 'flex-wrap gap-1.5 md:flex')} role="group" aria-label="What to show">
                {nodeKinds.map((kind) => (
                    <button key={kind} type="button" className={chip} aria-pressed={!options.hiddenNodes.has(kind)}
                        onClick={() => onChange({ ...options, hiddenNodes: flip(options.hiddenNodes, kind) })}>
                        {NODE_KINDS[kind]}
                    </button>
                ))}
                <span aria-hidden className="mx-1 w-px self-stretch bg-border" />
                {linkKinds.map((kind) => (
                    <button key={kind} type="button" className={chip} aria-pressed={!options.hiddenLinks.has(kind)}
                        onClick={() => onChange({ ...options, hiddenLinks: flip(options.hiddenLinks, kind) })}>
                        <Stroke colour={LINK_KINDS[kind].colour} dash={LINK_KINDS[kind].dash} />
                        {LINK_KINDS[kind].name}
                    </button>
                ))}
            </div>

            {span && (
                <div className={cn(open ? 'flex' : 'hidden', 'flex-wrap items-center gap-x-4 gap-y-1 text-xs md:flex')}>
                    {(['from', 'to'] as const).map((side) => {
                        const value = options[side] ?? (side === 'from' ? span[0] : span[1]);
                        return (
                            <label key={side} className="flex min-w-64 flex-1 items-center gap-2">
                                <span className="w-8 text-muted-foreground">{side === 'from' ? 'From' : 'To'}</span>
                                <input
                                    type="range"
                                    min={span[0]}
                                    max={span[1]}
                                    value={value}
                                    onChange={(e) => onChange({ ...options, [side]: Number(e.target.value) })}
                                    className="flex-1"
                                    aria-label={side === 'from' ? 'Records from' : 'Records to'}
                                    aria-valuetext={istTime(value)}
                                />
                                <span className="w-36 tabular-nums">{istTime(value)}</span>
                            </label>
                        );
                    })}
                    {(options.from !== null || options.to !== null) && (
                        <button type="button" className="underline" onClick={() => onChange({ ...options, from: null, to: null })}>All dates</button>
                    )}
                </div>
            )}
        </div>
    );
}
