// @ts-nocheck
'use client';

import * as React from 'react';
import { useState } from 'react';
import { cn } from '@/lib/utils';

export interface SrColumn<T> {
  header: string;
  accessorKey: keyof T | ((row: T) => React.ReactNode);
  className?: string;
  scope?: 'col' | 'row';
}

export interface SrTableAlternativeProps<T> {
  id?: string;
  caption: string;
  summary?: string;
  columns: SrColumn<T>[];
  data: T[];
  className?: string;
  ariaLabel?: string;
  /**
   * If true, keeps the table sr-only by default but provides a focusable
   * keyboard shortcut to reveal visually for accessibility debugging / low-vision users.
   */
  allowVisualToggle?: boolean;
}

/**
 * Reusable Screen-Reader-Only Table Alternative component.
 * Provides full WCAG 2.2 AA / Section 508 tabular accessibility
 * for complex canvas, WebGL, or SVG data representations (e.g. Graph, Map).
 */
export function SrTableAlternative<T extends Record<string, any>>({
  id,
  caption,
  summary,
  columns,
  data,
  className,
  ariaLabel,
  allowVisualToggle = false,
}: SrTableAlternativeProps<T>) {
  const [visuallyExposed, setVisuallyExposed] = useState(false);

  const getCellContent = (row: T, col: SrColumn<T>): React.ReactNode => {
    if (typeof col.accessorKey === 'function') {
      return col.accessorKey(row);
    }
    const val = row[col.accessorKey];
    if (val === undefined || val === null) return '—';
    if (typeof val === 'boolean') return val ? 'Yes' : 'No';
    return String(val);
  };

  return (
    <div
      id={id}
      className={cn(
        visuallyExposed
          ? 'block p-4 my-2 border rounded-lg bg-surface-elevated text-foreground shadow-sm overflow-x-auto max-h-96'
          : 'sr-only focus-within:not-sr-only focus-within:absolute focus-within:z-50 focus-within:p-4 focus-within:bg-background focus-within:border focus-within:border-primary focus-within:shadow-xl focus-within:rounded-lg',
        className
      )}
      aria-label={ariaLabel || caption}
    >
      {allowVisualToggle && (
        <div className="flex justify-between items-center mb-2 pb-2 border-b border-border">
          <span className="text-xs font-semibold text-muted-foreground">
            Accessible Table View
          </span>
          <button
            type="button"
            onClick={() => setVisuallyExposed(!visuallyExposed)}
            className="text-xs text-primary underline hover:no-underline focus-visible:ring-1"
          >
            {visuallyExposed ? 'Conceal table (screen-reader only)' : 'Show table view'}
          </button>
        </div>
      )}

      <table className="w-full text-left text-sm border-collapse" summary={summary}>
        <caption className="text-left font-bold text-base pb-2 text-foreground">
          {caption}
          {summary && <span className="block text-xs font-normal text-muted-foreground mt-0.5">{summary}</span>}
        </caption>
        <thead>
          <tr className="border-b border-border bg-surface-sunken">
            {columns.map((col, idx) => (
              <th
                key={idx}
                scope={col.scope || 'col'}
                className={cn('p-2 font-semibold text-xs text-muted-foreground', col.className)}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {data && data.length > 0 ? (
            data.map((row, rowIdx) => (
              <tr key={row.id || rowIdx} className="hover:bg-muted/10">
                {columns.map((col, colIdx) => (
                  <td key={colIdx} className={cn('p-2 text-xs text-foreground', col.className)}>
                    {getCellContent(row, col)}
                  </td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={columns.length} className="p-4 text-center text-xs text-muted-foreground">
                No data available in this view.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Screen-reader only alternative specifically formatted for Network Graph data.
 * Presents entities (nodes) and relations (edges) in structured accessible tables.
 */
export interface GraphSrTableAlternativeProps {
  caseId?: string;
  nodes?: Array<{
    id: string;
    label?: string;
    type?: string;
    centrality?: number | string;
    status?: string;
  }>;
  edges?: Array<{
    source: string;
    target: string;
    relationship?: string;
    weight?: number | string;
  }>;
}

export function GraphSrTableAlternative({
  caseId,
  nodes = [],
  edges = [],
}: GraphSrTableAlternativeProps) {
  const nodeColumns: SrColumn<any>[] = [
    { header: 'Entity ID', accessorKey: 'id' },
    { header: 'Label / Name', accessorKey: (n) => n.label || n.id },
    { header: 'Type / Role', accessorKey: (n) => n.type || 'Entity' },
    {
      header: 'Centrality Score',
      accessorKey: (n) =>
        n.centrality !== undefined ? (typeof n.centrality === 'number' ? n.centrality.toFixed(3) : n.centrality) : 'N/A',
    },
    { header: 'Status', accessorKey: (n) => n.status || 'Active' },
  ];

  const edgeColumns: SrColumn<any>[] = [
    { header: 'Source Entity', accessorKey: 'source' },
    { header: 'Relationship Type', accessorKey: (e) => e.relationship || 'CONNECTED_TO' },
    { header: 'Target Entity', accessorKey: 'target' },
    {
      header: 'Weight / Confidence',
      accessorKey: (e) => (e.weight !== undefined ? String(e.weight) : '1.0'),
    },
  ];

  return (
    <div className="sr-only focus-within:not-sr-only" aria-label="Graph Data Accessibility Tables">
      <SrTableAlternative
        id="sr-graph-nodes-table"
        caption={`Graph Entity Nodes ${caseId ? `for Case ${caseId}` : ''}`}
        summary="List of entities, suspects, and connected identities represented visually in the network canvas."
        columns={nodeColumns}
        data={nodes}
      />
      <SrTableAlternative
        id="sr-graph-edges-table"
        caption={`Graph Relationships and Connections ${caseId ? `for Case ${caseId}` : ''}`}
        summary="List of directed links and associations between entities in the network graph."
        columns={edgeColumns}
        data={edges}
      />
    </div>
  );
}

export default SrTableAlternative;
