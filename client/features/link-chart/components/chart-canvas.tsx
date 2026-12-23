'use client';

import { useEffect, useMemo } from 'react';
import {
    Background, BackgroundVariant, Controls, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, useNodesInitialized, useNodesState, useReactFlow, useViewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { Analysis } from '../analysis';
import { EntityNode, type EntityFlowNode } from './entity-node';
import { RecordEdge, type RecordFlowEdge } from './record-edge';
import type { Positions } from '../layout';
import { KIND_COLOUR, groupColour, type ChartStyle } from '../look';
import { linkLabel, type ChartView } from '../model';
import { LINK_KINDS, lineStyle } from '../types';

const nodeTypes = { entity: EntityNode };
const edgeTypes = { record: RecordEdge };
const BEND = 46;

export interface CanvasProps {
    view: ChartView;
    positions: Positions;
    analysis: Analysis;
    style: ChartStyle;
    pickedNode: string | null;
    pickedLink: string | null;
    /** When set, everything outside it is dimmed. */
    lit: { nodes: ReadonlySet<string>; links: ReadonlySet<string> } | null;
    /** Bring this node into the middle. */
    centreOn: string | null;
    onPickNode: (id: string) => void;
    onPickLink: (id: string) => void;
    onClear: () => void;
}

function Canvas({ view, positions, analysis, style, pickedNode, pickedLink, lit, centreOn, onPickNode, onPickLink, onClear }: CanvasProps) {
    const { fitView } = useReactFlow();
    // Labels on every line drown a busy chart, so they appear once the officer zooms in or picks the line.
    const labelled = useViewport().zoom >= 0.85;
    const mostLinks = useMemo(() => view.nodes.reduce((most, node) => Math.max(most, analysis.metrics.get(node.id)?.degree ?? 0), 1), [view.nodes, analysis]);
    const wanted = useMemo<EntityFlowNode[]>(
        () =>
            view.nodes.map((node) => {
                const m = analysis.metrics.get(node.id);
                const file = node.kind === 'evidence';
                const byGroup = style.colourBy === 'group' && m !== undefined && m.group >= 0;
                const ring = byGroup ? groupColour(m.group) : KIND_COLOUR[node.kind];
                return {
                    id: node.id,
                    type: 'entity',
                    position: positions[node.id] ?? { x: 0, y: 0 },
                    data: {
                        node,
                        picked: node.id === pickedNode,
                        dim: lit !== null && !lit.nodes.has(node.id),
                        ring,
                        // By the area and not the width, or one busy number would dwarf everything else.
                        scale: file ? 0.8 : style.sizeByLinks ? 0.85 + 0.6 * Math.sqrt((m?.degree ?? 0) / mostLinks) : 1,
                        degree: m?.degree ?? 0,
                        owner: analysis.owners.get(node.id) ?? null,
                    },
                    ariaLabel: node.label,
                };
            }),
        [view.nodes, positions, pickedNode, lit, analysis, style, mostLinks],
    );
    const [nodes, setNodes, onNodesChange] = useNodesState<EntityFlowNode>(wanted);

    // Keep a box where the officer dragged it.
    useEffect(() => {
        setNodes((current) => {
            const before = new Map(current.map((n) => [n.id, n]));
            return wanted.map((n) => {
                const old = before.get(n.id);
                return old ? { ...old, data: n.data } : n;
            });
        });
    }, [wanted, setNodes]);

    const shown = view.nodes.length;
    // Fitting before the boxes are measured leaves the outer ones cut off.
    const measured = useNodesInitialized();
    useEffect(() => {
        const timer = setTimeout(() => void fitView({ padding: '6%', duration: 250, maxZoom: 1.1 }), 60);
        return () => clearTimeout(timer);
    }, [positions, shown, measured, fitView]);

    useEffect(() => {
        if (centreOn) void fitView({ nodes: [{ id: centreOn }], duration: 300, maxZoom: 1.2 });
    }, [centreOn, fitView]);

    const edges = useMemo<RecordFlowEdge[]>(() => {
        const pairOf = (source: string, target: string) => [source, target].sort().join('|');
        const pairs = new Map<string, number>();
        for (const link of view.links) {
            const pair = pairOf(link.source, link.target);
            pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
        }
        const used = new Map<string, number>();
        return view.links.map((link) => {
            const pair = pairOf(link.source, link.target);
            const index = used.get(pair) ?? 0;
            used.set(pair, index + 1);
            const spread = (index - (pairs.get(pair)! - 1) / 2) * BEND;
            const look = lineStyle(link);
            const strong = link.id === pickedLink || (lit?.links.has(link.id) ?? false);
            // Busier lines are drawn thicker, up to about three times the base.
            const weight = Math.min(3, 1 + Math.log2(Math.max(1, link.events.length)) * 0.45);
            return {
                id: link.id,
                type: 'record',
                source: link.source,
                target: link.target,
                markerEnd: LINK_KINDS[link.kind].directed
                    ? { type: MarkerType.ArrowClosed, color: strong ? '#FFFFFF' : look.colour, width: 16, height: 16 }
                    : undefined,
                data: {
                    text: linkLabel(link),
                    colour: look.colour,
                    width: look.width * weight,
                    dash: look.dash,
                    // The bow is measured against the pair, not the arrow, so two directions part company.
                    bend: link.source < link.target ? spread : -spread,
                    strong,
                    dim: lit !== null && !lit.links.has(link.id),
                    labelled,
                },
            };
        });
    }, [view.links, pickedLink, lit, labelled]);

    return (
        <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onNodeClick={(_, node) => onPickNode(node.id)}
            onEdgeClick={(_, edge) => onPickLink(edge.id)}
            onPaneClick={onClear}
            nodesConnectable={false}
            minZoom={0.1}
            className="!bg-canvas [--xy-attribution-background-color:transparent] [--xy-controls-button-background-color:#1C2A48] [--xy-controls-button-background-color-hover:#24345C] [--xy-controls-button-color:#E6EAF3] [--xy-controls-button-color-hover:#FFFFFF] [--xy-controls-button-border-color:#3A4A70] [&_.react-flow__attribution_a]:!text-[#A3AEC6]"
        >
            <Background variant={BackgroundVariant.Dots} color="#2F426E" gap={26} size={1.4} />
            <Controls showInteractive={false} />
            <MiniMap
                className="!hidden md:!block"
                pannable
                zoomable
                nodeColor={(n) => (n.data as { ring?: string }).ring ?? '#4A5C8A'}
                maskColor="rgba(10,18,38,0.72)"
                style={{ background: '#0F1A35', border: '1px solid #2A3A63', borderRadius: 10 }}
            />
        </ReactFlow>
    );
}

export function ChartCanvas(props: CanvasProps) {
    return (
        <ReactFlowProvider>
            <Canvas {...props} />
        </ReactFlowProvider>
    );
}
