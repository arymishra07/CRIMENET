'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useCaseGraph } from '@/features/graph/api/use-case-graph';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';
import { useChart } from '../api/use-chart';
import { analyse } from '../analysis';
import { findingsFor } from '../findings';
import { grid, layout, type LayoutMode, type Positions } from '../layout';
import { count } from '@/lib/ist';
import { DEFAULT_STYLE, KIND_COLOUR, groupColour, type ChartStyle } from '../look';
import { EVERYTHING, MOST_BOXES, mostConnected, shortestPath, timeSpan, visibleChart, type Path, type ViewOptions } from '../model';
import { NODE_KINDS, type CaseChartData, type ChartLink, type NodeKind } from '../types';
import { ChartInsights } from './chart-insights';
import { ChartInspector } from './chart-inspector';
import { ChartToolbar } from './chart-toolbar';

const ChartCanvas = dynamic(() => import('./chart-canvas').then((m) => m.ChartCanvas), { ssr: false });

/** Calls, and transfers, read for one chart: RECORD_LIMIT in server/src/cases/case-chart.service.ts. */
const RECORDS_READ = 5000;

/** What is not on the chart, and why. */
const Said = ({ children }: { children: React.ReactNode }) => <p role="status" className="border-b px-3 py-1.5 text-[13px]">{children}</p>;

export function LinkChart({ caseId }: { caseId: string }) {
    const chart = useChart(caseId);
    const analysis = useCaseGraph(caseId);
    const [mode, setMode] = useState<LayoutMode>('web');
    const [options, setOptions] = useState<ViewOptions>(EVERYTHING);
    const [filesHidden, setFilesHidden] = useState(false);
    const [placed, setPlaced] = useState<{ key: string; positions: Positions; failed: boolean } | null>(null);
    const [pickedNode, setPickedNode] = useState<string | null>(null);
    const [pickedLink, setPickedLink] = useState<string | null>(null);
    const [pathFrom, setPathFrom] = useState<string | null>(null);
    const [pathTo, setPathTo] = useState<string | null>(null);
    const [centreOn, setCentreOn] = useState<string | null>(null);
    const [file, setFile] = useState<CaseChartData['evidence'][number] | null>(null);
    const [style, setStyle] = useState<ChartStyle>(DEFAULT_STYLE);

    const predictions = analysis.predictions.status === 'ready' ? analysis.predictions.data : null;
    const all = useMemo(() => {
        const nodes = chart.data?.nodes ?? [];
        const ids = new Set(nodes.map((n) => n.id));
        const suggested: ChartLink[] = (predictions ?? [])
            .filter(({ data }) => ids.has(data.node1Id) && ids.has(data.node2Id))
            .map(({ data }) => ({
                id: `predicted:${data.node1Id}>${data.node2Id}`,
                source: data.node1Id,
                target: data.node2Id,
                kind: 'predicted',
                note: null,
                confirmed: false,
                evidenceIds: [],
                events: [],
            }));
        return { nodes, links: [...(chart.data?.links ?? []), ...suggested] };
    }, [chart.data, predictions]);

    // Files and the lines that name people in them crowd a busy chart, so they start hidden there.
    if (!filesHidden && all.nodes.length > 12) {
        setFilesHidden(true);
        setOptions((o) => ({ ...o, hiddenNodes: new Set([...o.hiddenNodes, 'evidence' as const]), hiddenLinks: new Set([...o.hiddenLinks, 'named-in' as const]) }));
    }

    const view = useMemo(() => visibleChart(all, options), [all, options]);
    // Worked out on the whole chart, so a filter never changes what is said about a box.
    const insight = useMemo(() => analyse(all.nodes, all.links, chart.data?.newContacts), [all, chart.data]);
    const span = useMemo(() => timeSpan(all), [all]);
    const path: Path | 'none' | null = useMemo(
        () => (pathFrom && pathTo ? (shortestPath(view.links, pathFrom, pathTo) ?? 'none') : null),
        [view.links, pathFrom, pathTo],
    );
    const lit = useMemo(
        () => (path && path !== 'none' ? { nodes: new Set(path.nodes), links: new Set(path.links) } : null),
        [path],
    );

    // A chart that is too large to draw whole keeps what was picked, looked for or lies on the path.
    const drawn = useMemo(
        () => mostConnected(view, new Set([pickedNode, pathFrom, pathTo, ...(lit?.nodes ?? [])].filter((id) => id !== null))),
        [view, pickedNode, pathFrom, pathTo, lit],
    );
    // Positions come from the whole chart, so filtering never makes things jump about. Of a large one only what is drawn is arranged.
    const arranged = all.nodes.length > MOST_BOXES ? drawn : all;
    const ids = arranged.nodes.map((n) => n.id).join();
    const key = `${mode}:${arranged.links.length}:${ids}`;
    useEffect(() => {
        if (arranged.nodes.length === 0) return;
        let current = true;
        const nodeIds = arranged.nodes.map((n) => n.id);
        layout(nodeIds, arranged.links, mode).then(
            (positions) => { if (current) setPlaced({ key, positions, failed: false }); },
            () => { if (current) setPlaced({ key, positions: grid(nodeIds), failed: true }); },
        );
        return () => { current = false; };
        // The key names every box and the number of lines; the lists themselves are new objects at each render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);

    const findings = chart.data
        ? findingsFor(
            { node: all.nodes.find((n) => n.id === pickedNode), link: all.links.find((l) => l.id === pickedLink) },
            { ...chart.data, links: all.links },
            analysis,
        )
        : [];

    const pickNode = (id: string) => {
        if (pathFrom && !pathTo && id !== pathFrom) return setPathTo(id);
        setPickedLink(null);
        setPickedNode(id);
    };
    const pickLink = (id: string) => { setPickedNode(null); setPickedLink(id); };
    const startPath = (id: string | null) => { setPathFrom(id); setPathTo(null); };
    const clear = () => { if (!pathFrom) { setPickedNode(null); setPickedLink(null); } };

    if (chart.isPending) return <p role="status" className="p-6">Loading the link chart...</p>;
    if (chart.error) {
        return (
            <div role="alert" className="space-y-2 p-6">
                <p className="text-destructive">{chart.error.message}</p>
                <button type="button" className="underline" onClick={() => void chart.refetch()}>Try again</button>
            </div>
        );
    }
    const { undrawable } = chart.data;
    const leftOut = undrawable > 0 && (
        <Said>{undrawable === 1 ? '1 record is' : `${count(undrawable)} records are`} not drawn because one end was never identified.</Said>
    );
    if (all.nodes.length === 0) {
        return (
            <>
                {leftOut}
                <p className="p-6 text-muted-foreground">Nothing to draw yet. Add evidence that names people, or import call records or a bank statement.</p>
            </>
        );
    }

    return (
        <div className="flex h-full min-h-[34rem] w-full flex-col lg:flex-row">
            <div className="flex min-h-[28rem] min-w-0 flex-1 flex-col">
                <ChartToolbar
                    nodes={all.nodes}
                    links={all.links}
                    options={options}
                    onChange={setOptions}
                    mode={mode}
                    onMode={setMode}
                    span={span}
                    style={style}
                    onStyle={setStyle}
                    onFind={(id) => { setOptions({ ...options, around: null }); pickNode(id); setCentreOn(id); }}
                />
                {chart.data.truncated && (
                    <Said>Only the newest records are drawn: the chart reads {count(RECORDS_READ)} calls and {count(RECORDS_READ)} transfers, and this case has more. The timeline and Phone records hold them all.</Said>
                )}
                {leftOut}
                {drawn.nodes.length < view.nodes.length && (
                    <Said>
                        {count(drawn.nodes.length)} of {count(view.nodes.length)} boxes are drawn, those with the most links. Find brings any other one onto the chart with its lines; so does choosing fewer kinds or days.
                    </Said>
                )}
                {placed?.key === key && placed.failed && <Said>The boxes could not be arranged and stand in rows. Every box and line is there; drag them as you need.</Said>}
                {analysis.predictions.status === 'error' && (
                    <Said>
                        Possible links are not shown. {analysis.predictions.message}{' '}
                        <button type="button" className="underline" onClick={() => { analysis.predictions.retry(); analysis.communities.retry(); analysis.centrality.retry(); }}>Try again</button>
                    </Said>
                )}
                {analysis.anomalies.status === 'error' && (
                    <Said>Unusual transfers are not marked. {analysis.anomalies.message} <button type="button" className="underline" onClick={analysis.anomalies.retry}>Try again</button></Said>
                )}
                <div className="relative min-h-[26rem] flex-1 lg:min-h-0">
                    {placed?.key === key ? (
                        <ChartCanvas
                            view={drawn}
                            positions={placed.positions}
                            analysis={insight}
                            style={style}
                            pickedNode={pickedNode}
                            pickedLink={pickedLink}
                            lit={lit}
                            centreOn={centreOn}
                            onPickNode={pickNode}
                            onPickLink={pickLink}
                            onClear={clear}
                        />
                    ) : (
                        <p role="status" className="p-6">Arranging the chart...</p>
                    )}
                    {placed?.key === key && (
                        <ul aria-label="Key" className="pointer-events-none absolute left-3 top-3 hidden space-y-1 rounded-lg border border-[#2A3A63] bg-[#0F1A35]/90 px-3 py-2 text-[11px] text-[#C9D3EA] md:block">
                            {style.colourBy === 'kind'
                                ? (Object.keys(NODE_KINDS) as NodeKind[])
                                    .filter((kind) => view.nodes.some((n) => n.kind === kind))
                                    .map((kind) => (
                                        <li key={kind} className="flex items-center gap-2">
                                            <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: KIND_COLOUR[kind] }} />
                                            {NODE_KINDS[kind]}
                                        </li>
                                    ))
                                : insight.groups.slice(0, 6).map((group) => (
                                    <li key={group.index} className="flex items-center gap-2">
                                        <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: groupColour(group.index) }} />
                                        {all.nodes.find((n) => n.id === group.leader)?.label ?? 'Group'} ({group.members.length})
                                    </li>
                                ))}
                            {style.sizeByLinks && <li className="border-t border-[#2A3A63] pt-1 text-[#A3AEC6]">Bigger means more links</li>}
                        </ul>
                    )}
                </div>
            </div>

            <aside aria-label="Details" className="w-full overflow-y-auto border-t bg-card lg:w-80 lg:border-t-0 lg:border-l">
                <ChartInspector
                    view={view}
                    evidence={chart.data.evidence}
                    pickedNode={pickedNode}
                    pickedLink={pickedLink}
                    focused={options.around !== null}
                    pathFrom={pathFrom}
                    path={path}
                    onPickNode={pickNode}
                    onPickLink={pickLink}
                    onFocus={(id) => setOptions({ ...options, around: new Set([...(options.around ?? []), id]) })}
                    onShowAll={() => setOptions({ ...options, around: null })}
                    onPathFrom={startPath}
                    onOpenFile={setFile}
                    findings={findings}
                >
                    <ChartInsights
                        nodes={all.nodes}
                        analysis={insight}
                        onFocus={(id) => { pickNode(id); setCentreOn(id); }}
                        onShowGroup={(members) => setOptions({ ...options, around: new Set(members) })}
                    />
                </ChartInspector>
            </aside>

            <FileSheet file={file && { id: file.id, title: file.fileName, uploadedAt: file.uploadedAt }} page={null} onClose={() => setFile(null)} />
        </div>
    );
}
