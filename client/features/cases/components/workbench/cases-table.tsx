"use client";

import React, { useMemo, useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Lock, ArrowUpRight, Download, Shield } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/sentinel/core/data-table";
import { ClassificationBadge } from "@/components/sentinel/core/classification-badge";
import { StatusPill, StatusVariant } from "@/components/sentinel/core/status-pill";
import type { SubjectAvatar } from "@/components/sentinel/core/avatar-stack";
import { useCan } from "@/lib/hooks/use-can";

export interface CaseRecord {
  id: string;
  firNumber: string;
  firYear?: number;
  narrative?: string;
  offenseType?: string;
  status: "OPEN" | "UNDER_INVESTIGATION" | "CLOSED" | "ARCHIVED";
  classification: "ROUTINE" | "SENSITIVE" | "RESTRICTED";
  policeStationId?: string;
  legalHold?: boolean;
  policeStation?: { id: string; name: string } | null;
  assignments?: Array<{ role: string; user: { id: string; name: string } }>;
  updatedAt: string;
  createdAt: string;
}

export interface CasesTableProps {
  data: CaseRecord[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onSelectAll: (selectAll: boolean) => void;
  onCaseClick?: (caseItem: CaseRecord) => void;
  onBulkStatusUpdate?: (ids: string[], newStatus: string) => void;
  onBulkClassificationUpdate?: (ids: string[], newClassification: string) => void;
  onBulkExport?: (ids: string[]) => void;
  className?: string;
}

function mapStatusToPill(status: string): { variant: StatusVariant; label: string } {
  const map: Record<string, { variant: StatusVariant; label: string }> = {
    OPEN: { variant: "info", label: "Open" },
    UNDER_INVESTIGATION: { variant: "warning", label: "Investigating" },
    CLOSED: { variant: "success", label: "Closed" },
    ARCHIVED: { variant: "info", label: "Archived" },
  };
  return map[status] || { variant: "info", label: status || "Unknown" };
}

function formatRelative(dateStr?: string): string {
  if (!dateStr) return "—";
  const diffHrs = Math.floor((Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60));
  if (diffHrs < 1) return "Just now";
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return diffDays < 30 ? `${diffDays}d ago` : new Date(dateStr).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/** The officers the server says are assigned. Nobody is shown when there are none. */
export function assignedSubjects(item: Pick<CaseRecord, "assignments">): SubjectAvatar[] {
  return (item.assignments ?? []).map(({ user }) => ({
    id: user.id,
    name: user.name,
    initials: user.name.slice(0, 2).toUpperCase(),
  }));
}

export const CasesTable: React.FC<CasesTableProps> = ({
  data,
  selectedIds,
  onToggleSelect,
  onSelectAll,
  onCaseClick,
  onBulkStatusUpdate,
  onBulkClassificationUpdate,
  onBulkExport,
  className = "",
}) => {
  const router = useRouter();
  const [focusedIndex, setFocusedIndex] = useState<number>(-1);

  const canPerformBulk = useCan("case", "update");

  const handleRowClick = useCallback(
    (item: CaseRecord) => {
      onCaseClick ? onCaseClick(item) : router.push(`/cases/${item.id}`);
    },
    [onCaseClick, router]
  );

  // Keyboard navigation & selection
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName)) return;
      // Ctrl/Cmd+K opens the go-to list; it must not also move the row focus.
      if ((e.ctrlKey || e.metaKey || e.altKey) && e.key.toLowerCase() !== "a") return;
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        setFocusedIndex((prev) => (data.length ? (prev + 1) % data.length : -1));
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        setFocusedIndex((prev) => (data.length ? (prev - 1 + data.length) % data.length : -1));
      } else if (e.key === "x" || e.key === " ") {
        if (focusedIndex >= 0 && focusedIndex < data.length) {
          e.preventDefault();
          onToggleSelect(data[focusedIndex].id);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key === "a") {
        e.preventDefault();
        onSelectAll(selectedIds.size !== data.length);
      } else if (e.key === "Escape") {
        onSelectAll(false);
      } else if (e.key === "Enter" && focusedIndex >= 0 && focusedIndex < data.length) {
        e.preventDefault();
        handleRowClick(data[focusedIndex]);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [data, focusedIndex, onToggleSelect, onSelectAll, selectedIds.size, handleRowClick]);

  const columns = useMemo<any[]>(() => [
    {
      id: "select",
      header: () => (
        <Checkbox
          checked={data.length > 0 && selectedIds.size === data.length}
          onCheckedChange={(val) => onSelectAll(!!val)}
          aria-label="Select all cases"
        />
      ),
      cell: ({ row }: any) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={selectedIds.has(row.original.id)}
            onCheckedChange={() => onToggleSelect(row.original.id)}
            aria-label="Select case"
            className={data.indexOf(row.original) === focusedIndex ? "ring-2 ring-primary" : ""}
          />
        </div>
      ),
    },
    {
      accessorKey: "firNumber",
      header: "Case",
      cell: ({ row }: any) => {
        const c = row.original;
        return (
          <div className="flex flex-col min-w-[160px] max-w-[260px]">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <span className="truncate">{c.firNumber || c.id}</span>
              {c.classification === "RESTRICTED" && <Lock className="w-3.5 h-3.5 text-threat"  />}
              {c.classification === "SENSITIVE" && <Shield className="w-3.5 h-3.5 text-attention"  />}
              {c.legalHold && <Badge variant="destructive" className="text-[9px] py-0 px-1">Hold</Badge>}
            </div>
            <span className="text-xs text-muted-foreground truncate">{c.narrative || "No summary recorded"}</span>
          </div>
        );
      },
    },
    {
      accessorKey: "classification",
      header: "Classification",
      cell: ({ row }: any) => <ClassificationBadge level={row.original.classification || "ROUTINE"} />,
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }: any) => {
        const { variant, label } = mapStatusToPill(row.original.status);
        return <StatusPill status={variant} label={label} />;
      },
    },
    {
      id: "assignees",
      header: "Assigned",
      cell: ({ row }: any) => {
        const subjects = assignedSubjects(row.original);
        if (subjects.length === 0) return <span className="text-xs text-muted-foreground">Unassigned</span>;
        const [first, ...others] = subjects;
        return (
          <div className="flex items-center gap-2" title={subjects.map((s) => s.name).join(", ")}>
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary ring-1 ring-primary/15">
              {first.initials}
            </span>
            <span className="max-w-[110px] truncate text-xs text-foreground">{first.name}</span>
            {others.length > 0 && (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">+{others.length}</span>
            )}
          </div>
        );
      },
    },
    {
      accessorKey: "updatedAt",
      header: "Last activity",
      cell: ({ row }: any) => <span className="text-xs text-muted-foreground whitespace-nowrap">{formatRelative(row.original.updatedAt || row.original.createdAt)}</span>,
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }: any) => (
        <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
          <Button variant="ghost" size="icon-xs" aria-label={`Open ${row.original.firNumber || row.original.id}`} onClick={() => handleRowClick(row.original)}>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      ),
    },
  ], [data, selectedIds, focusedIndex, onSelectAll, onToggleSelect, handleRowClick]);

  return (
    <div className={`flex flex-col gap-2 relative ${className}`}>
      {selectedIds.size > 0 && (
        <div className="flex items-center justify-between p-2.5 px-4 rounded-lg bg-card border border-primary/40 shadow-md">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-xs text-foreground font-mono">{selectedIds.size} selected</span>
            <Button variant="ghost" size="xs" onClick={() => onSelectAll(false)} className="text-xs text-muted-foreground">Clear</Button>
          </div>
          {canPerformBulk ? (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="xs" onClick={() => onBulkStatusUpdate?.(Array.from(selectedIds), "UNDER_INVESTIGATION")}>
                Investigate
              </Button>
              {onBulkClassificationUpdate && (
                <Button variant="outline" size="xs" onClick={() => onBulkClassificationUpdate(Array.from(selectedIds), "RESTRICTED")} className="text-threat">
                  <Lock className="w-3 h-3 mr-1" /> Restrict
                </Button>
              )}
              {onBulkExport && (
                <Button variant="secondary" size="xs" onClick={() => onBulkExport(Array.from(selectedIds))}>
                  <Download className="w-3 h-3 mr-1" /> Export
                </Button>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-muted-foreground italic">Your role may not change cases</span>
          )}
        </div>
      )}

      <DataTable data={data} columns={columns} onRowClick={handleRowClick} className="w-full shadow-xs" />

      <p className="px-2 py-1 text-xs text-muted-foreground">
        Keyboard: arrow keys move, Space selects, Enter opens, Esc clears the selection.
      </p>
    </div>
  );
};

export default CasesTable;
