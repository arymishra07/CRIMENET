"use client";

import React, { useState } from 'react';
import { 
  X, 
  Copy, 
  Check, 
  Clock, 
  User, 
  Server, 
  Cpu, 
  ShieldAlert, 
  ShieldCheck, 
  AlertTriangle,
  FolderGit2,
  Terminal,
  ExternalLink,
  Layers,
  FileText
} from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import type { AuditLogEntry } from './types';
import { AuditDiffViewer } from './audit-diff-viewer';
import { AuditProofView } from './audit-proof-view';

interface AuditDetailDrawerProps {
  entry: AuditLogEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AuditDetailDrawer({ entry, open, onOpenChange }: AuditDetailDrawerProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'context' | 'diff' | 'proof'>('context');

  if (!entry) return null;

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const formattedDate = new Date(entry.createdAt).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const isHighSeverity = 
    entry.outcome === 'DENIED' || 
    entry.outcome === 'ERROR' || 
    entry.action === 'BREAK_GLASS' || 
    entry.action === 'TRIPWIRE_HIT' ||
    entry.action === 'USER_BAN';

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-2xl lg:max-w-3xl p-0 flex flex-col h-full bg-background border-l border-border shadow-2xl"
      >
        {/* Drawer Header */}
        <div className="p-6 border-b border-border bg-card/60 shrink-0">
          <SheetHeader className="p-0 gap-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge 
                  variant={
                    entry.outcome === 'SUCCESS' ? 'default' :
                    entry.outcome === 'DENIED' ? 'destructive' : 'outline'
                  }
                  className={`text-xs px-2.5 py-0.5 font-semibold ${
                    entry.outcome === 'SUCCESS' 
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' 
                      : ''
                  }`}
                >
                  {entry.outcome === 'SUCCESS' && <ShieldCheck className="w-3.5 h-3.5 mr-1 inline" />}
                  {entry.outcome === 'DENIED' && <ShieldAlert className="w-3.5 h-3.5 mr-1 inline" />}
                  {entry.outcome === 'ERROR' && <AlertTriangle className="w-3.5 h-3.5 mr-1 inline" />}
                  {entry.outcome}
                </Badge>

                <Badge variant="outline" className="font-mono text-xs">
                  Seq #{String(entry.seq)}
                </Badge>

                {isHighSeverity && (
                  <Badge variant="destructive" className="animate-pulse text-xs">
                    HIGH PRIORITY INCIDENT
                  </Badge>
                )}
              </div>
            </div>

            <SheetTitle className="text-xl font-bold font-mono tracking-tight text-foreground flex items-center gap-2 mt-1">
              <span>{entry.action}</span>
              <span className="text-muted-foreground font-sans text-xs font-normal">
                on <span className="font-mono font-medium text-foreground">{entry.resourceType}</span>
              </span>
            </SheetTitle>

            <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2 font-mono">
              <Clock className="w-3.5 h-3.5" />
              <span>{formattedDate} IST</span>
              <span>•</span>
              <span className="truncate">Event ID: {entry.id}</span>
            </SheetDescription>
          </SheetHeader>

          {/* Navigation Tabs */}
          <Tabs value={activeTab} onValueChange={(val: any) => setActiveTab(val)} className="mt-4">
            <TabsList className="grid w-full grid-cols-3 h-9">
              <TabsTrigger value="context" className="text-xs">
                Request Context
              </TabsTrigger>
              <TabsTrigger value="diff" className="text-xs">
                State Diff ({entry.before || entry.after ? '1' : '0'})
              </TabsTrigger>
              <TabsTrigger value="proof" className="text-xs">
                Chain & Proof
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* TAB 1: REQUEST CONTEXT */}
          {activeTab === 'context' && (
            <div className="space-y-5">
              {/* Purpose / Justification Callout */}
              {entry.purpose && (
                <div className="p-3.5 rounded-lg border border-primary/20 bg-primary/5 flex flex-col gap-1">
                  <span className="text-xs font-semibold text-primary flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    Operational Purpose / Justification
                  </span>
                  <p className="text-sm text-foreground/90 leading-relaxed font-sans font-medium">
                    {entry.purpose}
                  </p>
                </div>
              )}

              {/* Actor Identity Card */}
              <div className="rounded-lg border border-border bg-card p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-border/60 pb-2">
                  <h4 className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5" />
                    Actor Identity
                  </h4>
                  <Badge variant="outline" className="text-xs">
                    {entry.actorType}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-muted-foreground block">Name / Service</span>
                    <span className="font-medium text-foreground">
                      {entry.user?.name || entry.userId || 'System Internal Daemon'}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Email / Principal</span>
                    <span className="font-mono text-foreground">
                      {entry.user?.email || 'N/A'}
                    </span>
                  </div>
                  <div className="col-span-full">
                    <span className="text-muted-foreground block">User ID</span>
                    <span className="font-mono text-foreground select-all">
                      {entry.userId || 'system'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Target Resource & Case */}
              <div className="rounded-lg border border-border bg-card p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-border/60 pb-2">
                  <h4 className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                    <FolderGit2 className="w-3.5 h-3.5" />
                    Resource & Case Scope
                  </h4>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-muted-foreground block">Resource Type</span>
                    <span className="font-mono font-medium text-foreground">{entry.resourceType}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Resource ID</span>
                    <span className="font-mono font-medium text-foreground select-all">
                      {entry.resourceId || 'N/A'}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Associated Case</span>
                    <span className="font-mono font-medium text-primary">
                      {entry.caseId || 'GLOBAL_SYSTEM_SCOPE'}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Client IP Address</span>
                    <span className="font-mono font-medium text-foreground">
                      {entry.ipAddress || 'Internal Network'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Technical Request Diagnostics */}
              <div className="rounded-lg border border-border bg-card p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-border/60 pb-2">
                  <h4 className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5" />
                    Request Diagnostics & Session
                  </h4>
                </div>
                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between p-2 rounded bg-muted/40 font-mono">
                    <span className="text-muted-foreground">Request ID:</span>
                    <div className="flex items-center gap-1.5">
                      <span className="select-all truncate max-w-[280px] sm:max-w-md">{entry.requestId}</span>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5"
                        onClick={() => copyToClipboard(entry.requestId, 'requestId')}
                      >
                        {copiedKey === 'requestId' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      </Button>
                    </div>
                  </div>

                  {entry.sessionId && (
                    <div className="flex items-center justify-between p-2 rounded bg-muted/40 font-mono">
                      <span className="text-muted-foreground">Session ID:</span>
                      <div className="flex items-center gap-1.5">
                        <span className="select-all truncate max-w-[280px] sm:max-w-md">{entry.sessionId}</span>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5"
                          onClick={() => copyToClipboard(entry.sessionId || '', 'sessionId')}
                        >
                          {copiedKey === 'sessionId' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                        </Button>
                      </div>
                    </div>
                  )}

                  {entry.userAgent && (
                    <div className="p-2 rounded bg-muted/40 font-mono text-[11px] leading-relaxed">
                      <span className="text-muted-foreground block mb-0.5">User Agent:</span>
                      <span className="text-foreground/90 break-all select-all">{entry.userAgent}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Extended Metadata */}
              {entry.metadata && Object.keys(entry.metadata).length > 0 && (
                <div className="rounded-lg border border-border bg-card p-4 space-y-2">
                  <h4 className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    Additional Metadata
                  </h4>
                  <pre className="font-mono text-xs p-3 rounded bg-muted/40 overflow-x-auto text-foreground/90 whitespace-pre-wrap">
                    {JSON.stringify(entry.metadata, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: STATE DIFF */}
          {activeTab === 'diff' && (
            <div className="space-y-4">
              <div>
                <h4 className="text-sm font-semibold text-foreground">Before / After Audit Diff</h4>
                <p className="text-xs text-muted-foreground">
                  Exact state transition captured atomically in append-only storage.
                </p>
              </div>
              <AuditDiffViewer before={entry.before} after={entry.after} />
            </div>
          )}

          {/* TAB 3: CHAIN & PROOF */}
          {activeTab === 'proof' && (
            <div className="space-y-4">
              <div>
                <h4 className="text-sm font-semibold text-foreground">Is this entry unchanged?</h4>
                <p className="text-xs text-muted-foreground">
                  The server recomputes the SHA-256 hash of the entry and compares it with the stored one, and with the entry before it.
                </p>
              </div>
              <AuditProofView entry={entry} />
            </div>
          )}
        </div>

        {/* Drawer Footer */}
        <div className="p-4 border-t border-border bg-card/60 flex items-center justify-end text-xs text-muted-foreground shrink-0">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
