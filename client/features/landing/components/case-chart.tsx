'use client';

import { useEffect, useMemo, useState } from 'react';
import { ConnectionMode, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { FILES, LINES, NODES, type NodeKind, type SampleFile } from './sample-case';

const SIDES = [
  ['top', Position.Top],
  ['right', Position.Right],
  ['bottom', Position.Bottom],
  ['left', Position.Left],
] as const;

type EntityNode = Node<{ kind: NodeKind; name: string }, 'entity'>;

function Entity({ data }: NodeProps<EntityNode>) {
  const round = data.kind === 'Person';
  return (
    <div className={`border border-[#8AA2FF]/60 bg-[#1C2A48] px-3 py-1.5 text-[#E6EAF3] ${round ? 'rounded-full' : 'rounded-sm'}`}>
      <span className="block text-[11px] leading-4 text-[#A3AEC6]">{data.kind}</span>
      <span className="block text-sm font-medium leading-5 whitespace-nowrap">{data.name}</span>
      {SIDES.map(([id, position]) => (
        <Handle key={id} id={id} type="source" position={position} className="!pointer-events-none !opacity-0" />
      ))}
    </div>
  );
}

const nodeTypes = { entity: Entity };

/** Starts with nothing and adds one file at a time, once. Drawn complete when motion is unwelcome. */
function useAssembly(steps: number): number {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
    if (step >= steps) return;
    const timer = setTimeout(() => setStep(still ? steps : step + 1), still ? 0 : 650);
    return () => clearTimeout(timer);
  }, [step, steps]);
  return step;
}

export function CaseChart() {
  const step = useAssembly(FILES.length);
  const [selected, setSelected] = useState('calls');
  const [file, setFile] = useState<SampleFile | null>(null);
  const shown = useMemo(() => new Set(FILES.slice(0, step).map((f) => f.id)), [step]);
  const line = LINES.find((l) => l.id === selected)!;

  const nodes: EntityNode[] = NODES.map((n) => ({
    id: n.id,
    type: 'entity',
    position: { x: n.x, y: n.y },
    data: { kind: n.kind, name: n.name },
    style: { opacity: shown.has(n.from) ? 1 : 0, transition: 'opacity .4s' },
  }));

  const edges: Edge[] = LINES.filter((l) => shown.has(l.file)).map((l) => {
    const faded = file !== null && l.file !== file;
    const colour = l.inferred ? '#F2B441' : l.id === selected ? '#FFFFFF' : '#8AA2FF';
    return {
      id: l.id,
      source: l.source,
      target: l.target,
      sourceHandle: l.sourceSide,
      targetHandle: l.targetSide,
      label: l.label,
      style: { stroke: colour, strokeWidth: l.id === selected ? 2.5 : 1.5, strokeDasharray: l.inferred ? '6 5' : undefined, opacity: faded ? 0.15 : 1 },
      labelStyle: { fill: '#E6EAF3', fontSize: 12, opacity: faded ? 0.3 : 1 },
      labelBgStyle: { fill: '#101A33' },
      interactionWidth: 24,
    };
  });

  return (
    <figure className="overflow-hidden rounded-md border border-[#2C3D66] bg-[#101A33] text-[#E6EAF3]">
      <div className="flex flex-wrap items-center gap-2 border-b border-[#2C3D66] px-3 py-2" role="group" aria-label="Files in the sample case">
        {FILES.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={file === f.id}
            onClick={() => setFile(file === f.id ? null : f.id)}
            title={f.kind}
            className={`rounded-sm border px-2 py-1 font-mono text-xs ${file === f.id ? 'border-white bg-white text-[#14213D]' : 'border-[#3A4A70] hover:border-[#8AA2FF]'} ${shown.has(f.id) ? '' : 'opacity-30'}`}
          >
            {f.name}
          </button>
        ))}
        <span className="ml-auto text-xs text-[#A3AEC6]">Invented sample case</span>
      </div>

      <div className="h-[340px] sm:h-[380px] [--xy-attribution-background-color:transparent] [&_.react-flow]:!bg-transparent [&_.react-flow__attribution_a]:!text-[#A3AEC6]">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          // Each side of a node serves as either end of a line.
          connectionMode={ConnectionMode.Loose}
          onEdgeClick={(_, edge) => setSelected(edge.id)}
          fitView
          fitViewOptions={{ padding: '8%' }}
          nodesConnectable={false}
          nodesDraggable={false}
          panOnDrag={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
        />
      </div>

      <div className="border-t border-[#2C3D66] px-3 py-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lines on the chart">
          {LINES.map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={selected === l.id}
              onClick={() => setSelected(l.id)}
              className={`rounded-full border px-2.5 py-0.5 text-xs ${l.inferred ? 'border-dashed border-[#F2B441] text-[#F2B441]' : 'border-[#3A4A70]'} ${selected === l.id ? 'bg-[#24345C]' : 'hover:bg-[#1C2A48]'}`}
            >
              {l.label}
            </button>
          ))}
        </div>
        <figcaption aria-live="polite" className="mt-3 min-h-[3.5rem] text-sm">
          <span className={`block font-mono text-xs ${line.inferred ? 'text-[#F2B441]' : 'text-[#4CC7B3]'}`}>{line.where}</span>
          {line.text}
        </figcaption>
      </div>
    </figure>
  );
}
