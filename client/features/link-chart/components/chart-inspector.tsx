'use client';

import { ExplainabilityPanel } from '@/components/graph/explainability-panel';
import { InferredMark } from '@/features/people/components/inferred-mark';
import { istTime, lengthOfTime } from '@/lib/ist';
import type { ChartFinding } from '../findings';
import { linkLabel, rupees, type ChartView, type Path } from '../model';
import { LINK_KINDS, NODE_KINDS, type CaseChartData, type ChartLink } from '../types';

const button = 'rounded-md border px-2.5 py-1 text-sm hover:bg-muted';
const SHOWN_RECORDS = 50;

export interface InspectorProps {
    view: ChartView;
    evidence: CaseChartData['evidence'];
    pickedNode: string | null;
    pickedLink: string | null;
    focused: boolean;
    pathFrom: string | null;
    path: Path | 'none' | null;
    onPickNode: (id: string) => void;
    onPickLink: (id: string) => void;
    onFocus: (id: string) => void;
    onShowAll: () => void;
    onPathFrom: (id: string | null) => void;
    onOpenFile: (file: CaseChartData['evidence'][number]) => void;
    /** What the analysis says about the picked box or line. */
    findings?: ChartFinding[];
    /** Shown while nothing is picked. */
    children?: React.ReactNode;
}

function Records({ link }: { link: ChartLink }) {
    const events = [...link.events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    if (events.length === 0) return null;
    return (
        <section className="space-y-1">
            <h3 className="text-sm font-semibold">Records</h3>
            <ul className="divide-y text-xs">
                {events.slice(0, SHOWN_RECORDS).map((event, index) => (
                    <li key={index} className="flex justify-between gap-3 py-1 tabular-nums">
                        <span>{istTime(event.at)}</span>
                        <span className="text-muted-foreground">
                            {event.amount !== undefined ? rupees.format(event.amount) : event.seconds !== undefined ? lengthOfTime(event.seconds) : event.sms ? 'message' : ''}
                        </span>
                    </li>
                ))}
            </ul>
            {events.length > SHOWN_RECORDS && <p className="text-xs text-muted-foreground">Newest {SHOWN_RECORDS} of {events.length} shown.</p>}
        </section>
    );
}

export function ChartInspector(props: InspectorProps) {
    const { view, evidence, pickedNode, pickedLink, focused, pathFrom, path } = props;
    const why = <ExplainabilityPanel findings={props.findings ?? []} onOpenFile={props.onOpenFile} />;
    const name = (id: string) => view.nodes.find((n) => n.id === id)?.label ?? 'Not shown';
    const node = view.nodes.find((n) => n.id === pickedNode);
    const link = view.links.find((l) => l.id === pickedLink);

    if (pathFrom && !path) {
        return (
            <div className="space-y-3 p-4">
                <p className="text-sm">Path from <strong>{name(pathFrom)}</strong>. Now pick the other end on the chart.</p>
                <button type="button" className={button} onClick={() => props.onPathFrom(null)}>Cancel</button>
            </div>
        );
    }

    if (path) {
        return (
            <div className="space-y-3 p-4">
                <h2 className="text-base font-semibold">Shortest path</h2>
                {path === 'none' ? (
                    <p className="text-sm">No line on the chart connects these two with the current filters.</p>
                ) : (
                    <ol className="space-y-1 text-sm">
                        {path.nodes.map((id, index) => {
                            const step = index > 0 ? view.links.find((l) => l.id === path.links[index - 1]) : undefined;
                            return (
                                <li key={id}>
                                    {step && <span className="block pl-3 text-xs text-muted-foreground">{linkLabel(step)}</span>}
                                    <button type="button" className="underline" onClick={() => { props.onPathFrom(null); props.onPickNode(id); }}>{name(id)}</button>
                                </li>
                            );
                        })}
                    </ol>
                )}
                <button type="button" className={button} onClick={() => props.onPathFrom(null)}>Close path</button>
            </div>
        );
    }

    if (link) {
        const sources = evidence.filter((file) => link.evidenceIds.includes(file.id));
        return (
            <div className="space-y-4 p-4">
                <div>
                    <p className="text-xs text-muted-foreground">{LINK_KINDS[link.kind].name}</p>
                    <h2 className="text-base font-semibold break-all">{name(link.source)} {LINK_KINDS[link.kind].directed ? '→' : '–'} {name(link.target)}</h2>
                    <p className="text-sm">{linkLabel(link)}</p>
                </div>
                {link.kind === 'predicted' ? (
                    <p className="rounded-md border border-dashed border-attention p-2 text-sm">
                        Nothing records this. Software suggested it from shared connections, so check it before relying on it.
                    </p>
                ) : (
                    <>
                        {!link.confirmed && <p className="rounded-md border border-dashed border-attention p-2 text-sm">Nobody has confirmed this claim yet.</p>}
                        <section className="space-y-1">
                            <h3 className="text-sm font-semibold">Where it comes from</h3>
                            {sources.length === 0 && <p className="text-sm text-muted-foreground">No file is recorded for this line.</p>}
                            {sources.map((file) => (
                                <button key={file.id} type="button" className="block text-left text-sm break-all text-primary underline" onClick={() => props.onOpenFile(file)}>
                                    {file.fileName}{file.kind === 'FIR' ? ' (FIR: what the complaint says)' : file.kind === 'FIR_SUSPECTED' ? ' (looks like an FIR)' : ''}
                                </button>
                            ))}
                        </section>
                        <Records link={link} />
                    </>
                )}
                {why}
            </div>
        );
    }

    if (node) {
        const touching = view.links.filter((l) => l.source === node.id || l.target === node.id);
        const file = node.kind === 'evidence' ? evidence.find((e) => e.id === node.id) : undefined;
        return (
            <div className="space-y-4 p-4">
                <div>
                    <p className="text-xs text-muted-foreground">{NODE_KINDS[node.kind]}</p>
                    <h2 className="text-base font-semibold break-all">{node.label}</h2>
                    {node.detail && <p className="text-sm text-muted-foreground">{node.detail}</p>}
                    <InferredMark source={node.identitySource} />
                </div>
                <div className="flex flex-wrap gap-2">
                    <button type="button" className={button} onClick={() => props.onFocus(node.id)}>
                        {focused ? 'Add its neighbours' : 'Show only its neighbours'}
                    </button>
                    {focused && <button type="button" className={button} onClick={props.onShowAll}>Show everything</button>}
                    <button type="button" className={button} onClick={() => props.onPathFrom(node.id)}>Find a path from here</button>
                    {file && <button type="button" className={button} onClick={() => props.onOpenFile(file)}>Open the file</button>}
                </div>
                {why}
                <section className="space-y-1">
                    <h3 className="text-sm font-semibold">Lines ({touching.length})</h3>
                    <ul className="space-y-1">
                        {touching.map((l) => (
                            <li key={l.id}>
                                <button type="button" className="w-full rounded-md border px-2 py-1 text-left text-sm hover:bg-muted" onClick={() => props.onPickLink(l.id)}>
                                    <span className="block truncate">
                                        {LINK_KINDS[l.kind].directed ? (l.source === node.id ? 'to ' : 'from ') : ''}
                                        {name(l.source === node.id ? l.target : l.source)}
                                    </span>
                                    <span className="block text-xs text-muted-foreground">{linkLabel(l)}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            </div>
        );
    }

    return (
        <div className="space-y-4 p-4">
            <p className="text-sm text-muted-foreground">Pick a box or a line to see what it is and which file it came from.</p>
            {props.children}
        </div>
    );
}
