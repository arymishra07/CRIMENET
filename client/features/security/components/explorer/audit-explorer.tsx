"use client";

import { apiClient } from '@/lib/api/client';

import React, { useState, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTable, tableFeatures, type ColumnDef } from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { 
  Radio, 
  RefreshCw, 
  Search, 
  Activity, 
  Pause, 
  Play 
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuditTail } from '@/features/security/api/use-audit-tail';
import type { AuditLogEntry, AuditFilterState } from './types';

import { AuditFilterBar } from './audit-filter-bar';
import { AuditDetailDrawer } from './audit-detail-drawer';
import { AuditTableRow } from './audit-table-row';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';
import { ErrorState, LoadingState } from '@/features/cases/components/states';

interface ColumnConfig {
  id: string;
  header: string;
  width: string;
}

const TABLE_COLUMNS: ColumnConfig[] = [
  { id: 'timestamp', header: 'Time (IST) / Seq', width: '160px' },
  { id: 'actor', header: 'Actor', width: '180px' },
  { id: 'action', header: 'Action', width: '170px' },
  { id: 'outcome', header: 'Outcome', width: '110px' },
  { id: 'resource', header: 'Resource Target', width: '190px' },
  { id: 'caseId', header: 'Case Scope', width: '160px' },
  { id: 'ipAddress', header: 'Client IP', width: '120px' },
  { id: 'chain', header: 'Entry hash', width: '110px' },
  { id: 'actions', header: '', width: '80px' },
];

export function AuditExplorer() {
  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntry | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isLiveTail, setIsLiveTail] = useState(false);

  // Filter state
  const [filters, setFilters] = useState<AuditFilterState>({
    actor: '',
    action: '',
    outcome: '',
    caseId: '',
    resource: '',
    timeRange: 'all',
    ip: '',
    search: '',
  });

  // Live Tail SSE Hook
  const { logs: liveTailLogs, isConnected: isTailConnected } = useAuditTail(isLiveTail);

  // Actor type is filtered here: the server's `userId` takes an account id, not a kind of actor.
  const { data: serverData, error, isPending, refetch, isFetching } = useQuery({
    queryKey: ['audit-explorer-logs', filters.action],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/audit', {
        params: { query: filters.action ? { action: filters.action } : {} },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<{ data: AuditLogEntry[]; total?: number }>(result, (page) => Array.isArray(page.data));
    },
    staleTime: 15000,
    retry: false,
  });

  // Combine server logs + live tail streaming logs
  const combinedLogs = useMemo(() => {
    const base = serverData?.data ?? [];
    if (!liveTailLogs || liveTailLogs.length === 0) return base;

    const seen = new Set<string>();
    const merged: AuditLogEntry[] = [];

    // Prioritize live-tail logs first
    for (const log of liveTailLogs) {
      const key = String(log.id || log.seq);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(log);
      }
    }

    for (const log of base) {
      const key = String(log.id || log.seq);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(log);
      }
    }

    return merged;
  }, [serverData, liveTailLogs]);

  // Client-side filtering
  const filteredLogs = useMemo(() => {
    return combinedLogs.filter((entry) => {
      if (filters.actor && entry.actorType.toLowerCase() !== filters.actor.toLowerCase() && entry.userId !== filters.actor) {
        return false;
      }
      if (filters.action && entry.action.toLowerCase() !== filters.action.toLowerCase()) {
        return false;
      }
      if (filters.outcome && entry.outcome.toLowerCase() !== filters.outcome.toLowerCase()) {
        return false;
      }
      if (filters.caseId && (!entry.caseId || !entry.caseId.toLowerCase().includes(filters.caseId.toLowerCase()))) {
        return false;
      }
      if (filters.resource && (!entry.resourceType || !entry.resourceType.toLowerCase().includes(filters.resource.toLowerCase()))) {
        return false;
      }
      if (filters.ip && (!entry.ipAddress || !entry.ipAddress.includes(filters.ip))) {
        return false;
      }
      if (filters.timeRange && filters.timeRange !== 'all') {
        const eventTime = new Date(entry.createdAt).getTime();
        const now = Date.now();
        const diffMinutes = (now - eventTime) / (1000 * 60);
        if (filters.timeRange === '15m' && diffMinutes > 15) return false;
        if (filters.timeRange === '1h' && diffMinutes > 60) return false;
        if (filters.timeRange === '24h' && diffMinutes > 1440) return false;
        if (filters.timeRange === '7d' && diffMinutes > 10080) return false;
      }
      if (filters.search) {
        const query = filters.search.toLowerCase();
        const text = [
          entry.requestId,
          entry.action,
          entry.userId,
          entry.user?.name,
          entry.user?.email,
          entry.caseId,
          entry.resourceType,
          entry.resourceId,
          entry.purpose,
          entry.ipAddress
        ].filter(Boolean).join(' ').toLowerCase();

        if (!text.includes(query)) return false;
      }
      return true;
    });
  }, [combinedLogs, filters]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.actor) count++;
    if (filters.action) count++;
    if (filters.outcome) count++;
    if (filters.caseId) count++;
    if (filters.resource) count++;
    if (filters.timeRange && filters.timeRange !== 'all') count++;
    if (filters.ip) count++;
    if (filters.search) count++;
    return count;
  }, [filters]);

  const resetFilters = () => {
    setFilters({
      actor: '',
      action: '',
      outcome: '',
      caseId: '',
      resource: '',
      timeRange: 'all',
      ip: '',
      search: '',
    });
  };

  const openDetail = (entry: AuditLogEntry) => {
    setSelectedEntry(entry);
    setDrawerOpen(true);
  };

  // Tanstack Table schema
  const reactTableColumns = useMemo<ColumnDef<any, any>[]>(() => {
    return TABLE_COLUMNS.map((col) => ({
      id: col.id,
      header: col.header,
    }));
  }, []);

  useTable<any, any>({
    features: tableFeatures({}),
    data: filteredLogs as any,
    columns: reactTableColumns,
  });

  // Tanstack Virtualizer for virtualized table scrolling
  const tableContainerRef = useRef<HTMLDivElement>(null);

  const rowVirtualizer = useVirtualizer({
    count: filteredLogs.length,
    getScrollElement: () => tableContainerRef.current,
    estimateSize: () => 52,
    overscan: 8,
  });

  return (
    <div className="flex flex-col gap-4">
      {/* Top Banner & Live-Tail Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-4 rounded-lg border border-border bg-card">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-primary/10 rounded-lg">
            <Activity className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground">Audit entries</h3>
            <p className="text-xs text-muted-foreground">
              Each entry is hash-linked to the one before it.
              {!isPending && !error && ` Showing ${filteredLogs.length} of ${combinedLogs.length} loaded.`}
              {!!serverData?.total && serverData.total > serverData.data.length &&
                ` Filters search only these; the log holds ${serverData.total} entries.`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Live Tail Toggle */}
          <Button
            variant={isLiveTail ? 'default' : 'outline'}
            size="sm"
            onClick={() => setIsLiveTail(!isLiveTail)}
            className={`h-9 text-xs gap-2 font-medium ${
              isLiveTail ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : ''
            }`}
          >
            {isLiveTail ? (
              <>
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-white"></span>
                </span>
                <span>Live Tail Active</span>
                <Pause className="w-3 h-3 ml-1" />
              </>
            ) : (
              <>
                <Radio className="w-3.5 h-3.5 text-muted-foreground" />
                <span>Live Tail</span>
                <Play className="w-3 h-3 ml-0.5 opacity-60" />
              </>
            )}
          </Button>

          {/* Refresh Button */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            className="h-9 text-xs gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {/* Filter Chips Bar */}
      <AuditFilterBar
        filters={filters}
        onFilterChange={setFilters}
        onReset={resetFilters}
        activeCount={activeFilterCount}
      />

      {/* Virtualised Data Table */}
      <div className="border border-border rounded-lg overflow-hidden bg-card flex flex-col shadow-sm">
        {/* Table Header */}
        <div className="overflow-x-auto border-b border-border bg-muted/40">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                {TABLE_COLUMNS.map((col) => (
                  <th
                    key={col.id}
                    style={{ width: col.width }}
                    className="px-4 py-3 font-semibold text-muted-foreground whitespace-nowrap"
                  >
                    {col.header}
                  </th>
                ))}
              </tr>
            </thead>
          </table>
        </div>

        {/* Table Body Container with Virtual Scrolling */}
        <div
          ref={tableContainerRef}
          className="overflow-auto relative min-h-[460px] max-h-[640px]"
        >
          {error && combinedLogs.length === 0 ? (
            <div className="p-6">
              <ErrorState title="The audit log could not be loaded" message={error.message} onRetry={() => void refetch()} />
            </div>
          ) : isPending && combinedLogs.length === 0 ? (
            <LoadingState label="Loading audit entries..." />
          ) : combinedLogs.length === 0 ? (
            <p className="p-12 text-center text-sm text-muted-foreground">No audit entry has been recorded yet.</p>
          ) : filteredLogs.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-12 text-center text-muted-foreground">
              <Search className="w-8 h-8 mb-2 opacity-30" />
              <p className="font-semibold text-foreground">No matching audit logs found</p>
              <p className="text-xs mt-1 max-w-sm">
                Try loosening your filters or resetting the filter chips to view all cryptographic entries.
              </p>
              <Button variant="outline" size="sm" onClick={resetFilters} className="mt-4 text-xs">
                Reset All Filters
              </Button>
            </div>
          ) : (
            <div
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                width: '100%',
                position: 'relative',
              }}
            >
              <table className="w-full text-left text-xs absolute top-0 left-0">
                <tbody
                  style={{
                    transform: `translateY(${rowVirtualizer.getVirtualItems()[0]?.start ?? 0}px)`,
                  }}
                >
                  {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                    const entry = filteredLogs[virtualRow.index];
                    if (!entry) return null;

                    return (
                      <AuditTableRow
                        key={entry.id}
                        entry={entry}
                        height={virtualRow.size}
                        onSelect={openDetail}
                      />
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="p-3 border-t border-border bg-muted/20 flex flex-col sm:flex-row items-center justify-end text-xs text-muted-foreground gap-2">
          {error && combinedLogs.length > 0 && (
            <p role="alert" className="text-destructive sm:mr-auto">The list could not be refreshed: {error.message}</p>
          )}
          <div className="font-mono text-[11px]">
            {filteredLogs.length} entries shown
            {isLiveTail ? ` • ${isTailConnected ? 'Live tail connected' : 'Live tail not connected'}` : ''}
          </div>
        </div>
      </div>

      {/* Detail Drawer Slide-Over */}
      <AuditDetailDrawer
        entry={selectedEntry}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
      />
    </div>
  );
}