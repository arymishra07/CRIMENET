"use client";

import React, { useState } from 'react';
import { Plus, Minus, ArrowRight, Copy, Check, FileJson, Columns } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface AuditDiffViewerProps {
  before?: Record<string, any> | null;
  after?: Record<string, any> | null;
}

export function AuditDiffViewer({ before, after }: AuditDiffViewerProps) {
  const [viewMode, setViewMode] = useState<'unified' | 'split'>('unified');
  const [copied, setCopied] = useState(false);

  const hasBefore = before !== null && before !== undefined && Object.keys(before).length > 0;
  const hasAfter = after !== null && after !== undefined && Object.keys(after).length > 0;

  if (!hasBefore && !hasAfter) {
    return (
      <div className="p-4 rounded-lg border border-dashed border-border bg-muted/20 text-center text-sm text-muted-foreground">
        <FileJson className="w-8 h-8 mx-auto mb-2 opacity-40" />
        <p className="font-medium text-foreground">No State Modification</p>
        <p className="text-xs mt-1">This operation was read-only, informational, or produced no state mutations.</p>
      </div>
    );
  }

  // Collect all keys
  const allKeys = Array.from(
    new Set([...Object.keys(before || {}), ...Object.keys(after || {})])
  );

  const copyDiff = () => {
    const payload = JSON.stringify({ before, after }, null, 2);
    navigator.clipboard.writeText(payload);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const formatVal = (val: any) => {
    if (val === null) return 'null';
    if (val === undefined) return 'undefined';
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-xs">
            {allKeys.length} field{allKeys.length === 1 ? '' : 's'} tracked
          </Badge>
          {!hasBefore && (
            <Badge className="bg-emerald-500/10 text-emerald-500 border-emerald-500/20 text-xs">
              Entity Created
            </Badge>
          )}
          {!hasAfter && (
            <Badge variant="destructive" className="text-xs">
              Entity Erased
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setViewMode(viewMode === 'unified' ? 'split' : 'unified')}
          >
            <Columns className="w-3.5 h-3.5 mr-1" />
            {viewMode === 'unified' ? 'Side-by-Side' : 'Unified'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={copyDiff}
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500 mr-1" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      </div>

      {viewMode === 'unified' ? (
        <div className="font-mono text-xs rounded-md bg-muted/40 border border-border/60 overflow-hidden divide-y divide-border/40">
          {allKeys.map((key) => {
            const beforeVal = before ? before[key] : undefined;
            const afterVal = after ? after[key] : undefined;
            const isAdded = beforeVal === undefined && afterVal !== undefined;
            const isRemoved = beforeVal !== undefined && afterVal === undefined;
            const isChanged = !isAdded && !isRemoved && JSON.stringify(beforeVal) !== JSON.stringify(afterVal);
            const isUnchanged = !isAdded && !isRemoved && !isChanged;

            if (isUnchanged) {
              return (
                <div key={key} className="flex px-3 py-1.5 hover:bg-muted/50 text-muted-foreground">
                  <span className="w-6 text-center select-none text-muted-foreground/50"> </span>
                  <span className="font-semibold text-foreground/80 w-1/3 truncate pr-2">{key}:</span>
                  <span className="truncate w-2/3">{formatVal(afterVal)}</span>
                </div>
              );
            }

            if (isAdded) {
              return (
                <div key={key} className="flex px-3 py-1.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <span className="w-6 text-center select-none font-bold text-emerald-600 dark:text-emerald-400">
                    <Plus className="w-3 h-3 inline" />
                  </span>
                  <span className="font-semibold w-1/3 truncate pr-2">{key}:</span>
                  <span className="truncate w-2/3">{formatVal(afterVal)}</span>
                </div>
              );
            }

            if (isRemoved) {
              return (
                <div key={key} className="flex px-3 py-1.5 bg-destructive/10 text-destructive">
                  <span className="w-6 text-center select-none font-bold text-destructive">
                    <Minus className="w-3 h-3 inline" />
                  </span>
                  <span className="font-semibold w-1/3 truncate pr-2">{key}:</span>
                  <span className="truncate w-2/3 line-through">{formatVal(beforeVal)}</span>
                </div>
              );
            }

            // isChanged
            return (
              <div key={key} className="flex flex-col py-1">
                <div className="flex px-3 py-1 bg-destructive/10 text-destructive">
                  <span className="w-6 text-center select-none font-bold text-destructive">
                    <Minus className="w-3 h-3 inline" />
                  </span>
                  <span className="font-semibold w-1/3 truncate pr-2">{key}:</span>
                  <span className="truncate w-2/3 line-through">{formatVal(beforeVal)}</span>
                </div>
                <div className="flex px-3 py-1 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <span className="w-6 text-center select-none font-bold text-emerald-600 dark:text-emerald-400">
                    <Plus className="w-3 h-3 inline" />
                  </span>
                  <span className="font-semibold w-1/3 truncate pr-2">{key}:</span>
                  <span className="truncate w-2/3 font-medium">{formatVal(afterVal)}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 font-mono text-xs">
          <div className="flex flex-col border border-border/80 rounded-md bg-muted/30 overflow-hidden">
            <div className="px-3 py-1.5 border-b border-border/60 bg-muted/60 font-semibold text-muted-foreground flex items-center justify-between">
              <span>Before (Prior State)</span>
              <Badge variant="outline" className="text-[10px] h-4">OLD</Badge>
            </div>
            <pre className="p-3 overflow-x-auto text-xs leading-relaxed text-foreground/90 whitespace-pre-wrap">
              {hasBefore ? JSON.stringify(before, null, 2) : '// No prior state'}
            </pre>
          </div>
          <div className="flex flex-col border border-border/80 rounded-md bg-muted/30 overflow-hidden">
            <div className="px-3 py-1.5 border-b border-border/60 bg-muted/60 font-semibold text-muted-foreground flex items-center justify-between">
              <span>After (Post State)</span>
              <Badge variant="outline" className="text-[10px] h-4 text-emerald-500 border-emerald-500/30">NEW</Badge>
            </div>
            <pre className="p-3 overflow-x-auto text-xs leading-relaxed text-foreground/90 whitespace-pre-wrap">
              {hasAfter ? JSON.stringify(after, null, 2) : '// Erased / Deleted'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
