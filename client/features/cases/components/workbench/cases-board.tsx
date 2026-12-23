"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  FolderOpen,
  ArrowRight,
  ArrowLeft,
  Lock,
  Shield,
  Clock,
  MoreVertical,
  ExternalLink,
  ChevronRight,
} from "lucide-react";
import { ClassificationBadge } from "@/components/sentinel/core/classification-badge";
import { AvatarStack } from "@/components/sentinel/core/avatar-stack";
import { assignedSubjects, type CaseRecord } from "./cases-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export type BoardStatus = "OPEN" | "UNDER_INVESTIGATION" | "CLOSED" | "ARCHIVED";

export type CaseBoardItem = CaseRecord;

export interface CasesBoardProps {
  cases: CaseBoardItem[];
  onCaseClick?: (caseItem: CaseBoardItem) => void;
  onStatusChange?: (caseId: string, newStatus: BoardStatus) => void;
  className?: string;
}

interface ColumnConfig {
  id: BoardStatus;
  label: string;
  subtitle: string;
  accentColor: string;
  borderClass: string;
  bgHeaderClass: string;
}

const COLUMNS: ColumnConfig[] = [
  {
    id: "OPEN",
    label: "Open",
    subtitle: "New intake & triage",
    accentColor: "bg-blue-500",
    borderClass: "border-blue-500/30",
    bgHeaderClass: "bg-blue-500/10 text-blue-500",
  },
  {
    id: "UNDER_INVESTIGATION",
    label: "Under investigation",
    subtitle: "Active evidence & link analysis",
    accentColor: "bg-amber-500",
    borderClass: "border-amber-500/30",
    bgHeaderClass: "bg-amber-500/10 text-amber-500",
  },
  {
    id: "CLOSED",
    label: "Closed",
    subtitle: "Chargesheet filed / disposed",
    accentColor: "bg-emerald-500",
    borderClass: "border-emerald-500/30",
    bgHeaderClass: "bg-emerald-500/10 text-emerald-500",
  },
  {
    id: "ARCHIVED",
    label: "Archived",
    subtitle: "Historical repository",
    accentColor: "bg-slate-500",
    borderClass: "border-slate-500/30",
    bgHeaderClass: "bg-slate-500/10 text-slate-500",
  },
];

function formatRelative(dateStr?: string): string {
  if (!dateStr) return "—";
  const date = new Date(dateStr);
  const diffHrs = Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60));
  if (diffHrs < 1) return "Just now";
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays}d ago`;
}

export const CasesBoard: React.FC<CasesBoardProps> = ({
  cases,
  onCaseClick,
  onStatusChange,
  className = "",
}) => {
  const router = useRouter();
  const [draggedCaseId, setDraggedCaseId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<BoardStatus | null>(null);

  // Group cases by status
  const groupedCases = useMemo(() => {
    const map: Record<BoardStatus, CaseBoardItem[]> = {
      OPEN: [],
      UNDER_INVESTIGATION: [],
      CLOSED: [],
      ARCHIVED: [],
    };

    cases.forEach((c) => {
      const s = c.status as BoardStatus;
      if (map[s]) {
        map[s].push(c);
      } else {
        map.OPEN.push(c);
      }
    });

    return map;
  }, [cases]);

  const handleCardClick = (item: CaseBoardItem) => {
    if (onCaseClick) {
      onCaseClick(item);
    } else {
      router.push(`/cases/${item.id}`);
    }
  };

  // Drag and drop handlers
  const handleDragStart = (e: React.DragEvent, caseId: string) => {
    e.dataTransfer.setData("text/plain", caseId);
    setDraggedCaseId(caseId);
  };

  const handleDragOver = (e: React.DragEvent, colId: BoardStatus) => {
    e.preventDefault();
    if (dragOverCol !== colId) {
      setDragOverCol(colId);
    }
  };

  const handleDragLeave = () => {
    setDragOverCol(null);
  };

  const handleDrop = (e: React.DragEvent, targetStatus: BoardStatus) => {
    e.preventDefault();
    setDragOverCol(null);
    const caseId = e.dataTransfer.getData("text/plain") || draggedCaseId;
    // Archiving needs a reason and a supervisor or station head, so a card cannot be dragged there.
    if (caseId && onStatusChange && targetStatus !== "ARCHIVED") {
      onStatusChange(caseId, targetStatus);
    }
    setDraggedCaseId(null);
  };

  // Quick cycle status
  const handleShiftStatus = (caseId: string, currentStatus: BoardStatus, forward = true) => {
    const statuses: BoardStatus[] = ["OPEN", "UNDER_INVESTIGATION", "CLOSED", "ARCHIVED"];
    const idx = statuses.indexOf(currentStatus);
    const nextIdx = forward ? idx + 1 : idx - 1;
    if (nextIdx >= 0 && nextIdx < statuses.length && onStatusChange) {
      onStatusChange(caseId, statuses[nextIdx]);
    }
  };

  return (
    <div
      className={`grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 h-full items-start overflow-x-auto pb-4 ${className}`}
    >
      {COLUMNS.map((col) => {
        const columnCases = groupedCases[col.id] || [];
        const isDragOver = dragOverCol === col.id;

        return (
          <div
            key={col.id}
            onDragOver={(e) => handleDragOver(e, col.id)}
            onDragLeave={handleDragLeave}
            onDrop={(e) => handleDrop(e, col.id)}
            className={`flex flex-col rounded-xl bg-card/60 border transition-colors min-h-[500px] max-h-[calc(100vh-240px)] ${
              isDragOver ? "border-primary ring-2 ring-primary/20 bg-primary/5" : "border-border/80"
            }`}
          >
            {/* Column Header */}
            <div className="flex items-center justify-between p-3.5 border-b border-border/80 bg-background/60 rounded-t-xl">
              <div className="flex items-center gap-2">
                <span className={`w-2.5 h-2.5 rounded-full ${col.accentColor}`} />
                <div>
                  <h3 className="text-sm font-semibold text-foreground leading-tight">
                    {col.label}
                  </h3>
                  <p className="text-[11px] text-muted-foreground">{col.subtitle}</p>
                </div>
              </div>
              <Badge variant="secondary" className="font-mono text-xs px-2 py-0.5">
                {columnCases.length}
              </Badge>
            </div>

            {/* Column Body / Cards List */}
            <div className="flex-1 p-2.5 space-y-2.5 overflow-y-auto scrollbar-thin">
              {columnCases.length === 0 ? (
                <div className="flex flex-col items-center justify-center p-8 text-center border border-dashed border-border/60 rounded-lg text-muted-foreground/60 text-xs">
                  <span>No cases in this stage</span>
                  <span className="text-[10px] mt-1 text-muted-foreground/40">Drag cases here to update</span>
                </div>
              ) : (
                columnCases.map((item) => {
                  const isRestricted = item.classification === "RESTRICTED";
                  const subjects = assignedSubjects(item);

                  return (
                    <motion.div
                      key={item.id}
                      layout
                      draggable
                      onDragStart={(e: any) => handleDragStart(e as any, item.id)}
                      onClick={() => handleCardClick(item)}
                      whileHover={{ y: -2 }}
                      className="group p-3.5 rounded-lg border border-border bg-background shadow-xs hover:shadow-md hover:border-primary/50 transition-all cursor-grab active:cursor-grabbing flex flex-col gap-2.5 relative"
                    >
                      {/* Top Row: FIR and Badges */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-bold text-xs text-foreground font-mono">
                          <span className="truncate">{item.firNumber || item.id}</span>
                          {isRestricted && (
                            <span title="Restricted Access" className="text-threat shrink-0">
                              <Lock className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </div>
                        <ClassificationBadge level={item.classification || "ROUTINE"} />
                      </div>

                      {/* Title & Narrative */}
                      <div>
                        {item.offenseType && (
                          <span className="text-[11px] font-semibold text-primary block truncate mb-0.5">
                            {item.offenseType}
                          </span>
                        )}
                        <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                          {item.narrative || "No narrative details recorded."}
                        </p>
                      </div>

                      {/* Bottom Footer: Officers + Date */}
                      <div className="flex items-center justify-between pt-1 border-t border-border/40 text-xs">
                        <div className="flex items-center gap-1.5">
                          {subjects.length === 0 ? (
                            <span className="text-[11px] text-muted-foreground">Unassigned</span>
                          ) : (
                            <AvatarStack subjects={subjects} maxCount={2} className="scale-75 origin-left" />
                          )}
                        </div>

                        <div className="flex items-center gap-1 text-[11px] text-muted-foreground font-mono">
                          <Clock className="w-3 h-3" />
                          <span>{formatRelative(item.updatedAt || item.createdAt)}</span>
                        </div>
                      </div>

                      {/* Quick Move Buttons (Visible on hover) */}
                      <div
                        className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity flex items-center justify-end gap-1 pt-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {col.id !== "OPEN" && col.id !== "ARCHIVED" && (
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => handleShiftStatus(item.id, col.id, false)}
                            title="Shift status left"
                          >
                            <ArrowLeft className="w-3 h-3" />
                          </Button>
                        )}
                        {col.id !== "CLOSED" && col.id !== "ARCHIVED" && (
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => handleShiftStatus(item.id, col.id, true)}
                            title="Shift status right"
                          >
                            <ArrowRight className="w-3 h-3" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => handleCardClick(item)}
                          title="Open case file"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </Button>
                      </div>
                    </motion.div>
                  );
                })
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default CasesBoard;
