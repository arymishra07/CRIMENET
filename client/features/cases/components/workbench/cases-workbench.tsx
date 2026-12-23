"use client";

import React, { useState, useMemo, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Table as TableIcon, Kanban, Clock, Plus, RefreshCw } from "lucide-react";
import { apiClient } from "@/lib/api/client";
import { AppError } from "@/lib/api/error";
import { INLINE_ERRORS } from "@/lib/api/inline-errors";
import { formatIST, humanise } from "../../lib/format";
import { ErrorState } from "../states";
import { useSession } from "@/features/auth/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CasesFilters, CaseFilterState, SavedViewId } from "./cases-filters";
import { CasesTable, CaseRecord } from "./cases-table";
import { CasesBoard, BoardStatus } from "./cases-board";
import { CasesEmptyState } from "./empty-state";

export type WorkbenchViewMode = "table" | "board" | "timeline";

export interface CasesWorkbenchProps {
  initialCases?: CaseRecord[];
  className?: string;
}

const PAGE_SIZE = 100;

interface CasePage {
  data: CaseRecord[];
  total: number;
  totalPages: number;
}

const isAssignedTo = (c: CaseRecord, userId: string | undefined) =>
  c.assignments?.some((a) => a.user.id === userId) ?? false;

const needsReview = (c: CaseRecord) => !!c.legalHold || c.status === "OPEN";

const DEFAULT_FILTERS: CaseFilterState = {
  savedView: "all",
  search: "",
  status: "ALL",
  classification: "ALL",
  staleDays: 30,
};

export const CasesWorkbench: React.FC<CasesWorkbenchProps> = ({
  initialCases,
  className = "",
}) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: session } = useSession();

  const [viewMode, setViewMode] = useState<WorkbenchViewMode>("table");
  const [filters, setFilters] = useState<CaseFilterState>(DEFAULT_FILTERS);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [page, setPage] = useState(1);
  const [writeError, setWriteError] = useState<string | null>(null);

  const { data: casePage, error: loadError, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["cases", "list", page],
    queryFn: async (): Promise<CasePage> => {
      const res = await apiClient.GET("/api/cases", {
        params: { query: { page, pageSize: PAGE_SIZE } },
        headers: INLINE_ERRORS,
      });
      if (res.error || !Array.isArray(res.data?.data?.data)) {
        throw new AppError(res.error?.message || "The case list could not be loaded.", res.response?.status ?? 500);
      }
      return res.data.data;
    },
    enabled: !initialCases,
    retry: false,
  });

  const rawCases: CaseRecord[] = useMemo(() => initialCases ?? casePage?.data ?? [], [initialCases, casePage]);
  const total = initialCases ? initialCases.length : (casePage?.total ?? 0);
  const totalPages = casePage?.totalPages ?? 1;
  const loadFailed = !initialCases && !casePage && !isLoading;

  const userStationId = (session?.user as any)?.policeStationId;
  const currentUserId = (session?.user as any)?.id;

  // Filter cases based on active filter state and saved views
  const filteredCases = useMemo(() => {
    return rawCases.filter((c) => {
      if (filters.search.trim()) {
        const q = filters.search.toLowerCase();
        const matches = [c.firNumber, c.narrative, c.offenseType].some(
          (field) => field?.toLowerCase().includes(q)
        );
        if (!matches) return false;
      }
      if (filters.status !== "ALL" && c.status !== filters.status) return false;
      if (filters.classification !== "ALL" && c.classification !== filters.classification) return false;

      if (filters.savedView === "my_cases") {
        if (!isAssignedTo(c, currentUserId)) return false;
      } else if (filters.savedView === "my_station") {
        if (userStationId && c.policeStationId !== userStationId) return false;
      } else if (filters.savedView === "needs_review") {
        if (!needsReview(c)) return false;
      } else if (filters.savedView === "stale") {
        const updated = new Date(c.updatedAt || c.createdAt).getTime();
        if (updated > Date.now() - filters.staleDays * 86400000) return false;
      } else if (filters.savedView === "restricted") {
        if (c.classification !== "RESTRICTED") return false;
      }
      return true;
    });
  }, [rawCases, filters, currentUserId, userStationId]);

  // Compute counts for saved view badges
  const viewCounts = useMemo<Partial<Record<SavedViewId, number>>>(() => {
    const counts: Partial<Record<SavedViewId, number>> = {
      all: rawCases.length,
      my_cases: 0,
      my_station: 0,
      needs_review: 0,
      stale: 0,
      restricted: 0,
    };
    const staleTime = Date.now() - 30 * 86400000;
    rawCases.forEach((c) => {
      if (isAssignedTo(c, currentUserId)) counts.my_cases! += 1;
      if (userStationId && c.policeStationId === userStationId) counts.my_station! += 1;
      if (needsReview(c)) counts.needs_review! += 1;
      if (new Date(c.updatedAt || c.createdAt).getTime() <= staleTime) counts.stale! += 1;
      if (c.classification === "RESTRICTED") counts.restricted! += 1;
    });
    return counts;
  }, [rawCases, currentUserId, userStationId]);

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const handleSelectAll = useCallback(
    (selectAll: boolean) => {
      setSelectedIds(selectAll ? new Set(filteredCases.map((c) => c.id)) : new Set());
    },
    [filteredCases]
  );

  const updateStatusMutation = useMutation({
    mutationFn: async ({ caseId, status }: { caseId: string; status: string }) => {
      const res = await apiClient.PATCH('/api/cases/{caseId}', {
        params: { path: { caseId } },
        body: { status },
        headers: INLINE_ERRORS,
      });
      if (res.error) {
        throw new AppError(res.error.message || "The server refused the change.", res.response?.status ?? 500);
      }
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cases"] }),
  });

  const handleStatusChange = (caseId: string, newStatus: BoardStatus) => {
    setWriteError(null);
    updateStatusMutation.mutate(
      { caseId, status: newStatus },
      { onError: (err) => setWriteError(`Status not changed: ${err.message}`) },
    );
  };

  const handleBulkStatusUpdate = async (ids: string[], newStatus: string) => {
    setWriteError(null);
    const results = await Promise.allSettled(
      ids.map((id) => updateStatusMutation.mutateAsync({ caseId: id, status: newStatus })),
    );
    const failed = ids.filter((_, i) => results[i]?.status === "rejected");
    setSelectedIds(new Set(failed));
    if (failed.length > 0) setWriteError(`${failed.length} of ${ids.length} cases were not updated.`);
  };

  const goToPage = (next: number) => {
    setSelectedIds(new Set());
    setPage(next);
  };

  const byLastUpdate = useMemo(
    () =>
      [...filteredCases].sort(
        (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
      ),
    [filteredCases]
  );

  return (
    <div className={`flex flex-col gap-5 w-full ${className}`}>
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-1 border-b border-border/80">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Cases</h1>
            {!loadFailed && !isLoading && (
              <Badge variant="outline" className="font-mono text-xs">
                Showing {filteredCases.length} of {total}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            The cases your account can open.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-stretch sm:self-auto sm:justify-end">
          <div className="inline-flex items-center p-0.5 rounded-lg border border-border bg-muted/60">
            <button
              onClick={() => setViewMode("table")}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                viewMode === "table" ? "bg-background text-foreground shadow-xs font-semibold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              <span>Table</span>
            </button>
            <button
              onClick={() => setViewMode("board")}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                viewMode === "board" ? "bg-background text-foreground shadow-xs font-semibold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              <span>Board</span>
            </button>
            <button
              onClick={() => setViewMode("timeline")}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                viewMode === "timeline" ? "bg-background text-foreground shadow-xs font-semibold" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Timeline</span>
            </button>
          </div>

          <Button variant="outline" size="icon-sm" onClick={() => refetch()} disabled={isFetching} title="Refresh cases">
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
          </Button>

          <Button size="sm" onClick={() => router.push("/cases/new")} className="flex items-center gap-1.5 px-3 h-8 text-xs">
            <Plus className="w-3.5 h-3.5" />
            <span>New case</span>
          </Button>
        </div>
      </div>

      <CasesFilters filters={filters} onChange={setFilters} onReset={() => setFilters(DEFAULT_FILTERS)} counts={loadFailed || isLoading ? {} : viewCounts} />

      {writeError && <p role="alert" className="text-sm text-destructive">{writeError}</p>}
      {loadError && casePage && (
        <p role="alert" className="text-sm text-destructive">
          The list could not be refreshed, so it may be out of date: {loadError.message}
        </p>
      )}
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>Page {page} of {totalPages}. Search, views and counts cover this page only.</span>
          <Button variant="outline" size="xs" disabled={page <= 1} onClick={() => goToPage(page - 1)}>Previous</Button>
          <Button variant="outline" size="xs" disabled={page >= totalPages} onClick={() => goToPage(page + 1)}>Next</Button>
        </div>
      )}

      {isLoading ? (
        <div className="flex flex-col items-center justify-center p-16 text-muted-foreground gap-3">
          <RefreshCw className="w-6 h-6 animate-spin text-primary" />
          <span className="text-xs font-mono">Loading cases…</span>
        </div>
      ) : loadFailed ? (
        <ErrorState title="Cases could not be loaded" message={loadError?.message} onRetry={() => void refetch()} />
      ) : rawCases.length === 0 ? (
        <CasesEmptyState type="onboarding" onCreateCase={() => router.push("/cases/new")} onResetFilters={() => setFilters(DEFAULT_FILTERS)} />
      ) : filteredCases.length === 0 ? (
        <CasesEmptyState type="no-filter-match" searchQuery={filters.search} onResetFilters={() => setFilters(DEFAULT_FILTERS)} />
      ) : (
        <div className="w-full">
          {viewMode === "table" && (
            <CasesTable
              data={filteredCases}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleSelect}
              onSelectAll={handleSelectAll}
              onCaseClick={(c) => router.push(`/cases/${c.id}`)}
              onBulkStatusUpdate={handleBulkStatusUpdate}
            />
          )}

          {viewMode === "board" && (
            <CasesBoard
              cases={filteredCases}
              onCaseClick={(c) => router.push(`/cases/${c.id}`)}
              onStatusChange={handleStatusChange}
            />
          )}

          {viewMode === "timeline" && (
            <div className="p-4 rounded-xl border border-border bg-card/40">
              <div className="max-w-3xl mx-auto py-4">
                <div className="mb-6 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">Cases by last update</h3>
                  <span className="text-xs font-mono text-muted-foreground">{byLastUpdate.length} cases</span>
                </div>
                <ol className="space-y-3">
                  {byLastUpdate.map((c) => (
                    <li key={c.id} className="rounded-lg border border-border/60 bg-background p-3 text-sm">
                      <button type="button" className="font-semibold hover:underline" onClick={() => router.push(`/cases/${c.id}`)}>
                        FIR {c.firNumber || c.id}
                      </button>
                      <p className="text-xs text-muted-foreground">
                        {humanise(c.status)}. Last updated {formatIST(c.updatedAt || c.createdAt)}
                      </p>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default CasesWorkbench;