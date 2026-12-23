'use client';

import { BaseEdge, useInternalNode, type Edge, type EdgeProps, type InternalNode } from '@xyflow/react';
import { NODE_HEIGHT, NODE_WIDTH } from '../layout';
import { BUBBLE } from './entity-node';

export type RecordFlowEdge = Edge<
    { text: string; colour: string; width: number; dash?: string; bend: number; dim: boolean; strong: boolean; labelled: boolean },
    'record'
>;

function centre(node: InternalNode) {
    const width = node.measured.width ?? NODE_WIDTH;
    const height = node.measured.height ?? NODE_HEIGHT;
    const { x, y } = node.internals.positionAbsolute;
    const scale = (node.data as { scale?: number }).scale ?? 1;
    return { x: x + width / 2, y: y + height / 2, radius: (BUBBLE * scale) / 2 + 3 };
}

/** Where the line from a bubble's middle towards a point leaves the bubble. */
function rim(from: ReturnType<typeof centre>, towards: { x: number; y: number }) {
    const dx = towards.x - from.x;
    const dy = towards.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    return { x: from.x + (dx / length) * from.radius, y: from.y + (dy / length) * from.radius };
}

/** A line between two bubbles. Several lines between the same pair bow apart so each can be picked. */
export function RecordEdge({ id, source, target, data, markerEnd }: EdgeProps<RecordFlowEdge>) {
    const from = useInternalNode(source);
    const to = useInternalNode(target);
    if (!from || !to || !data) return null;

    const a = centre(from);
    const b = centre(to);
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const control = {
        x: (a.x + b.x) / 2 - ((b.y - a.y) / length) * data.bend,
        y: (a.y + b.y) / 2 + ((b.x - a.x) / length) * data.bend,
    };
    const start = rim(a, control);
    const end = rim(b, control);

    return (
        <BaseEdge
            id={id}
            path={`M ${start.x},${start.y} Q ${control.x},${control.y} ${end.x},${end.y}`}
            markerEnd={markerEnd}
            interactionWidth={18}
            label={data?.labelled || data?.strong ? data.text : undefined}
            labelX={0.25 * start.x + 0.5 * control.x + 0.25 * end.x}
            labelY={0.25 * start.y + 0.5 * control.y + 0.25 * end.y}
            labelStyle={{ fill: '#E6EAF3', fontSize: 11, fontWeight: 500, opacity: data.dim ? 0.15 : 1 }}
            labelShowBg
            labelBgStyle={{ fill: '#0F1A35', stroke: data.colour, strokeWidth: 1, opacity: data.dim ? 0.3 : 0.95 }}
            labelBgBorderRadius={9}
            labelBgPadding={[6, 3]}
            style={{
                stroke: data.strong ? '#FFFFFF' : data.colour,
                strokeWidth: data.strong ? data.width + 1.4 : data.width,
                strokeDasharray: data.dash,
                strokeLinecap: 'round',
                opacity: data.dim ? 0.12 : 0.9,
            }}
        />
    );
}
