'use client';

import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Car, FileText, Landmark, MapPin, Phone, User } from 'lucide-react';
import { isInferred } from '@/features/people/lib/identity';
import { NODE_HEIGHT, NODE_WIDTH } from '../layout';
import { NODE_KINDS, type ChartNode, type NodeKind } from '../types';

export const NODE_ICONS: Record<NodeKind, React.ComponentType<{ className?: string }>> = {
    person: User,
    phone: Phone,
    account: Landmark,
    vehicle: Car,
    location: MapPin,
    evidence: FileText,
};

export type EntityFlowNode = Node<
    {
        node: ChartNode;
        dim: boolean;
        picked: boolean;
        /** Outline colour: the kind's, or the group's when colouring by group. */
        ring: string;
        /** 1 is the usual size. Boxes with more links are drawn larger. */
        scale: number;
        /** How many others this one is linked to, shown in the tooltip. */
        degree: number;
        /** Who a phone, account or vehicle belongs to, when the chart says so. */
        owner: string | null;
    },
    'entity'
>;

export const BUBBLE = 64;

/** Lines are drawn to the bubble's rim by the edge itself, so both handles sit unseen in the middle. */
const HIDDEN = { left: '50%', top: '50%', opacity: 0, pointerEvents: 'none' as const };

const initials = (name: string) =>
    name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]!.toUpperCase())
        .join('');

export function EntityNode({ data }: NodeProps<EntityFlowNode>) {
    const { node, dim, picked, ring, scale, degree, owner } = data;
    const Icon = NODE_ICONS[node.kind];
    const code = node.kind === 'phone' || node.kind === 'account' || node.kind === 'vehicle';
    const inferred = isInferred(node.identitySource);
    const size = BUBBLE * scale;

    return (
        <div
            title={`${NODE_KINDS[node.kind]}: ${node.label}${inferred ? ' (inferred from a FIR, not confirmed)' : ''}. Linked to ${degree}.`}
            style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}
            className={`relative transition-opacity duration-200 ${dim ? 'opacity-20' : ''}`}
        >
            <div
                className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full transition-all duration-300"
                style={{
                    width: size,
                    height: size,
                    background: '#1B2747',
                    border: `2.5px ${inferred ? 'dashed' : 'solid'} ${ring}`,
                    boxShadow: picked ? '0 0 0 3px #FFFFFF' : undefined,
                }}
            >
                {node.kind === 'person' ? (
                    <span className="font-semibold tracking-wide" style={{ color: ring, fontSize: 15 * scale }}>{initials(node.label) || '?'}</span>
                ) : (
                    <Icon className="text-[#E6EAF3]" />
                )}
            </div>
            <div className="absolute left-1/2 w-36 -translate-x-1/2 text-center" style={{ top: `calc(50% + ${size / 2 + 6}px)` }}>
                <span className={`block truncate text-[13px] font-semibold leading-4 text-[#F1F4FB] ${code ? 'font-mono text-xs' : ''}`}>{node.label}</span>
                <span className="block truncate text-[11px] leading-4 text-[#8FA0C4]">{inferred ? 'Inferred name' : (owner ?? node.detail ?? NODE_KINDS[node.kind])}</span>
            </div>
            <Handle type="target" position={Position.Left} style={HIDDEN} isConnectable={false} />
            <Handle type="source" position={Position.Right} style={HIDDEN} isConnectable={false} />
        </div>
    );
}
