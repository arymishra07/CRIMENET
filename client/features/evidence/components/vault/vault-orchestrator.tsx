"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Clock, LayoutGrid, List, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/sentinel/core/empty-state";
import { cn } from "@/lib/utils";
import { VaultGrid, type EvidenceItem } from "./vault-grid";
import { VaultList } from "./vault-list";
import { VaultTimeline } from "./vault-timeline";

export interface VaultOrchestratorProps {
  data: EvidenceItem[];
  isLoading?: boolean;
  onOpen?: (item: EvidenceItem) => void;
  /** Stands at the end of the heading, such as the button for an upload. */
  action?: ReactNode;
}

type ViewMode = "GRID" | "LIST" | "TIMELINE";
const VIEWS: Array<{ mode: ViewMode; label: string; icon: LucideIcon }> = [
  { mode: "LIST", label: "List view", icon: List },
  { mode: "GRID", label: "Grid view", icon: LayoutGrid },
  { mode: "TIMELINE", label: "Timeline view", icon: Clock },
];

type Show = "ALL" | EvidenceItem["status"];
const SHOWS: Array<{ show: Show; label: string }> = [
  { show: "ALL", label: "All" },
  { show: "warning", label: "Need a check" },
  { show: "error", label: "Failed or held back" },
  { show: "info", label: "Being read" },
];

export function VaultOrchestrator({ data, isLoading, onOpen, action }: VaultOrchestratorProps) {
  const [viewMode, setViewMode] = useState<ViewMode>("LIST");
  const [show, setShow] = useState<Show>("ALL");

  const countOf = (one: Show) => (one === "ALL" ? data.length : data.filter(({ status }) => status === one).length);
  // A choice that has run empty, because the last file of it was dealt with, shows all again.
  const active = countOf(show) > 0 ? show : "ALL";
  const shown = useMemo(() => (active === "ALL" ? data : data.filter(({ status }) => status === active)), [data, active]);
  const choices = SHOWS.filter((one) => one.show === "ALL" || countOf(one.show) > 0);

  return (
    <section aria-labelledby="evidence-title" className="flex h-full flex-col overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b px-4 py-3">
        <h2 id="evidence-title" className="flex items-baseline gap-2.5 text-lg font-semibold leading-[26px]">
          Evidence
          <span className="text-[13px] font-normal text-muted-foreground">{shown.length} {shown.length === 1 ? "file" : "files"}</span>
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center rounded-lg border p-0.5">
            {VIEWS.map(({ mode, label, icon: Icon }) => (
              <Button key={mode} variant={viewMode === mode ? "secondary" : "ghost"} size="icon-sm" onClick={() => setViewMode(mode)} title={label} aria-label={label} aria-pressed={viewMode === mode}>
                <Icon aria-hidden="true" />
              </Button>
            ))}
          </div>
          {action}
        </div>
        {choices.length > 1 && (
          <div role="group" aria-label="Which files" className="flex w-full flex-wrap gap-2">
            {choices.map((one) => (
              <button
                key={one.show}
                type="button"
                aria-pressed={active === one.show}
                onClick={() => setShow(one.show)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-[13px] leading-[18px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  active === one.show ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {one.label} <span className="tabular-nums">{countOf(one.show)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {isLoading ? (
        <p role="status" className="px-4 py-10 text-center text-sm text-muted-foreground">Loading the files of this case...</p>
      ) : shown.length === 0 ? (
        <div className="flex justify-center p-8">
          <EmptyState title="No files to show" description="This case has no evidence yet." />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {viewMode === "GRID" && <VaultGrid data={shown} onItemClick={onOpen} />}
          {viewMode === "LIST" && <VaultList data={shown} onItemClick={onOpen} />}
          {viewMode === "TIMELINE" && <VaultTimeline data={shown} />}
        </div>
      )}
    </section>
  );
}
