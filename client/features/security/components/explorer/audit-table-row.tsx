"use client";

import React from 'react';
import { 
  ShieldCheck, 
  ShieldAlert, 
  AlertTriangle, 
  Link2, 
  Eye, 
  User, 
  Server, 
  Cpu 
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { AuditLogEntry } from './types';

interface AuditTableRowProps {
  entry: AuditLogEntry;
  height: number;
  onSelect: (entry: AuditLogEntry) => void;
}

export function AuditTableRow({ entry, height, onSelect }: AuditTableRowProps) {
  const isDenied = entry.outcome === 'DENIED';
  const isError = entry.outcome === 'ERROR';
  const isBreakGlass = entry.action === 'BREAK_GLASS';
  const isTripwire = entry.action === 'TRIPWIRE_HIT';

  const date = new Date(entry.createdAt);
  const timeStr = date.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const dateStr = date.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
  });

  return (
    <tr
      key={entry.id}
      onClick={() => onSelect(entry)}
      style={{ height: `${height}px` }}
      className={`border-b border-border/50 hover:bg-muted/40 transition-colors cursor-pointer select-none ${
        isBreakGlass ? 'bg-red-500/5 hover:bg-red-500/10 border-l-2 border-l-red-600' :
        isTripwire ? 'bg-amber-500/5 hover:bg-amber-500/10 border-l-2 border-l-amber-600' :
        isDenied ? 'bg-destructive/5 hover:bg-destructive/10 border-l-2 border-l-destructive' :
        isError ? 'bg-amber-500/5 hover:bg-amber-500/10 border-l-2 border-l-amber-500' : ''
      }`}
    >
      {/* Timestamp / Seq */}
      <td style={{ width: '160px' }} className="px-4 py-2.5 whitespace-nowrap align-middle">
        <div className="flex flex-col font-mono text-xs">
          <span className="font-semibold text-foreground/90">{timeStr}</span>
          <span className="text-[11px] text-muted-foreground">{dateStr} • #{String(entry.seq)}</span>
        </div>
      </td>

      {/* Actor */}
      <td style={{ width: '180px' }} className="px-4 py-2.5 whitespace-nowrap align-middle">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[10px] h-5 px-1.5 font-mono">
            {entry.actorType === 'USER' && <User className="w-2.5 h-2.5 mr-1" />}
            {entry.actorType === 'SYSTEM' && <Server className="w-2.5 h-2.5 mr-1" />}
            {entry.actorType === 'SERVICE' && <Cpu className="w-2.5 h-2.5 mr-1" />}
            {entry.actorType}
          </Badge>
          <div className="flex flex-col truncate max-w-[120px]">
            <span className="text-xs font-medium text-foreground truncate">
              {entry.user?.name || entry.userId || 'Internal'}
            </span>
            {entry.user?.email && (
              <span className="text-[10px] text-muted-foreground truncate">{entry.user.email}</span>
            )}
          </div>
        </div>
      </td>

      {/* Action */}
      <td style={{ width: '170px' }} className="px-4 py-2.5 whitespace-nowrap align-middle">
        <div className="flex items-center gap-1.5">
          <Badge
            variant={isBreakGlass || isTripwire ? 'destructive' : 'secondary'}
            className={`font-mono text-xs ${
              isBreakGlass ? 'bg-red-600 text-white font-bold animate-pulse' :
              isTripwire ? 'bg-amber-600 text-white font-bold' :
              entry.action === 'WARRANT_APPROVE' ? 'bg-purple-600/20 text-purple-600 dark:text-purple-400 border-purple-500/30' :
              entry.action === 'CASE_UPDATE' ? 'bg-blue-600/20 text-blue-600 dark:text-blue-400 border-blue-500/30' : ''
            }`}
          >
            {(isBreakGlass || isTripwire) && <AlertTriangle className="w-3 h-3 mr-1 inline" />}
            {entry.action}
          </Badge>
        </div>
      </td>

      {/* Outcome */}
      <td style={{ width: '110px' }} className="px-4 py-2.5 whitespace-nowrap align-middle">
        <Badge
          variant={
            entry.outcome === 'SUCCESS' ? 'default' :
            entry.outcome === 'DENIED' ? 'destructive' : 'outline'
          }
          className={`text-[11px] font-semibold ${
            entry.outcome === 'SUCCESS' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' : ''
          }`}
        >
          {entry.outcome === 'SUCCESS' && <ShieldCheck className="w-3 h-3 mr-1 inline" />}
          {entry.outcome === 'DENIED' && <ShieldAlert className="w-3 h-3 mr-1 inline" />}
          {entry.outcome === 'ERROR' && <AlertTriangle className="w-3 h-3 mr-1 inline" />}
          {entry.outcome}
        </Badge>
      </td>

      {/* Resource */}
      <td style={{ width: '190px' }} className="px-4 py-2.5 whitespace-nowrap align-middle">
        <div className="flex flex-col font-mono text-xs truncate">
          <span className="font-semibold text-foreground/90">{entry.resourceType}</span>
          <span className="text-[11px] text-muted-foreground truncate select-all">
            {entry.resourceId || '—'}
          </span>
        </div>
      </td>

      {/* Case Scope */}
      <td style={{ width: '160px' }} className="px-4 py-2.5 whitespace-nowrap align-middle">
        {entry.caseId ? (
          <Badge variant="outline" className="font-mono text-[11px] text-primary border-primary/30">
            {entry.caseId}
          </Badge>
        ) : (
          <span className="text-muted-foreground text-xs font-mono">—</span>
        )}
      </td>

      {/* Client IP */}
      <td style={{ width: '120px' }} className="px-4 py-2.5 whitespace-nowrap align-middle">
        <span className="font-mono text-xs text-muted-foreground">
          {entry.ipAddress || 'Internal'}
        </span>
      </td>

      {/* Integrity Chain */}
      <td style={{ width: '110px' }} className="px-4 py-2.5 whitespace-nowrap align-middle">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-mono">
          <Link2 aria-hidden className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{entry.entryHash ? `${entry.entryHash.slice(0, 6)}...` : 'None'}</span>
        </div>
      </td>

      {/* Actions */}
      <td style={{ width: '80px' }} className="px-4 py-2.5 whitespace-nowrap align-middle">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-primary gap-1"
          onClick={(e) => {
            e.stopPropagation();
            onSelect(entry);
          }}
        >
          <Eye className="w-3.5 h-3.5" />
          Inspect
        </Button>
      </td>
    </tr>
  );
}
