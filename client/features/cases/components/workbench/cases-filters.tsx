"use client";

import React, { useMemo } from "react";
import {
  Search,
  X,
  Bookmark,
  ShieldAlert,
  Clock,
  UserCheck,
  Building2,
  AlertTriangle,
  RotateCcw,
  Check,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export type SavedViewId =
  | "all"
  | "my_cases"
  | "my_station"
  | "needs_review"
  | "stale"
  | "restricted";

export interface CaseFilterState {
  savedView: SavedViewId;
  search: string;
  status: string; // 'ALL' | 'OPEN' | 'UNDER_INVESTIGATION' | 'CLOSED' | 'ARCHIVED'
  classification: string; // 'ALL' | 'ROUTINE' | 'SENSITIVE' | 'RESTRICTED'
  staleDays: number;
}

export interface CasesFiltersProps {
  filters: CaseFilterState;
  onChange: (nextFilters: CaseFilterState) => void;
  onReset: () => void;
  counts?: Partial<Record<SavedViewId, number>>;
  className?: string;
}

const SAVED_VIEWS: Array<{
  id: SavedViewId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}> = [
  { id: "all", label: "All cases", icon: Bookmark, description: "All visible cases in jurisdiction" },
  { id: "my_cases", label: "My cases", icon: UserCheck, description: "Cases directly assigned to you" },
  { id: "my_station", label: "My station", icon: Building2, description: "Cases under your home police station" },
  { id: "needs_review", label: "Open or on hold", icon: AlertTriangle, description: "Still open, or under legal hold" },
  { id: "stale", label: "Stale (> 30d)", icon: Clock, description: "Inactive cases with no updates for over 30 days" },
  { id: "restricted", label: "Restricted", icon: ShieldAlert, description: "Restricted sensitivity classification" },
];

export const CasesFilters: React.FC<CasesFiltersProps> = ({
  filters,
  onChange,
  onReset,
  counts = {},
  className = "",
}) => {
  const handleSavedViewSelect = (viewId: SavedViewId) => {
    onChange({
      ...filters,
      savedView: viewId,
      // Preset specifics when picking a view
      classification: viewId === "restricted" ? "RESTRICTED" : filters.classification,
    });
  };

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange({
      ...filters,
      search: e.target.value,
    });
  };

  const handleClearSearch = () => {
    onChange({
      ...filters,
      search: "",
    });
  };

  const handleStatusChange = (status: string) => {
    onChange({
      ...filters,
      status,
    });
  };

  const handleClassificationChange = (classification: string) => {
    onChange({
      ...filters,
      classification,
    });
  };

  const handleRemoveFilter = (key: keyof CaseFilterState) => {
    if (key === "search") onChange({ ...filters, search: "" });
    else if (key === "status") onChange({ ...filters, status: "ALL" });
    else if (key === "classification") onChange({ ...filters, classification: "ALL" });
    else if (key === "savedView") onChange({ ...filters, savedView: "all" });
  };

  // Derive active filter chips for display
  const activeChips = useMemo(() => {
    const list: Array<{ id: string; key: keyof CaseFilterState; label: string; value: string }> = [];

    if (filters.savedView !== "all") {
      const match = SAVED_VIEWS.find((v) => v.id === filters.savedView);
      list.push({
        id: "savedView",
        key: "savedView",
        label: "View",
        value: match?.label || filters.savedView,
      });
    }

    if (filters.search.trim()) {
      list.push({
        id: "search",
        key: "search",
        label: "Search",
        value: `"${filters.search}"`,
      });
    }

    if (filters.status && filters.status !== "ALL") {
      list.push({
        id: "status",
        key: "status",
        label: "Status",
        value: filters.status.replace("_", " "),
      });
    }

    if (filters.classification && filters.classification !== "ALL") {
      list.push({
        id: "classification",
        key: "classification",
        label: "Classification",
        value: filters.classification,
      });
    }

    return list;
  }, [filters]);

  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      {/* 1. Saved Views Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
        <span className="text-xs font-medium text-muted-foreground mr-1 shrink-0 flex items-center gap-1">
          <Bookmark className="w-3.5 h-3.5" />
          Views:
        </span>
        {SAVED_VIEWS.map((view) => {
          const isActive = filters.savedView === view.id;
          const Icon = view.icon;
          const count = counts[view.id];

          return (
            <button
              key={view.id}
              onClick={() => handleSavedViewSelect(view.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all whitespace-nowrap shrink-0 border ${
                isActive
                  ? "bg-primary text-primary-foreground border-primary shadow-xs font-semibold"
                  : "bg-background text-foreground/80 hover:bg-muted border-border hover:text-foreground"
              }`}
              title={view.description}
            >
              <Icon className="w-3.5 h-3.5 opacity-80" />
              <span>{view.label}</span>
              {typeof count === "number" && (
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono font-bold ${
                    isActive
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 2. Secondary controls: Search + Dropdown selectors */}
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Search input */}
        <div className="relative flex-1 min-w-[240px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <Input
            value={filters.search}
            onChange={handleSearchChange}
            placeholder="Search by FIR number, offence or narrative..."
            className="pl-9 pr-8 h-8.5 text-xs bg-background"
          />
          {filters.search && (
            <button
              onClick={handleClearSearch}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Status Dropdown / Filter */}
        <div className="flex items-center gap-1 text-xs">
          <label htmlFor="case-status-select" className="sr-only">
            Case Status
          </label>
          <select
            id="case-status-select"
            value={filters.status}
            onChange={(e) => handleStatusChange(e.target.value)}
            className="h-8.5 px-2.5 rounded-md border border-border bg-background text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="ALL">All statuses</option>
            <option value="OPEN">Open</option>
            <option value="UNDER_INVESTIGATION">Under investigation</option>
            <option value="CLOSED">Closed</option>
            <option value="ARCHIVED">Archived</option>
          </select>
        </div>

        {/* Classification Filter */}
        <div className="flex items-center gap-1 text-xs">
          <label htmlFor="case-classification-select" className="sr-only">
            Classification Level
          </label>
          <select
            id="case-classification-select"
            value={filters.classification}
            onChange={(e) => handleClassificationChange(e.target.value)}
            className="h-8.5 px-2.5 rounded-md border border-border bg-background text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="ALL">All classifications</option>
            <option value="ROUTINE">Routine</option>
            <option value="SENSITIVE">Sensitive</option>
            <option value="RESTRICTED">Restricted</option>
          </select>
        </div>

        {/* Reset Button */}
        {activeChips.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onReset}
            className="h-8.5 text-xs text-muted-foreground hover:text-foreground px-2"
          >
            <RotateCcw className="w-3 h-3 mr-1" />
            Reset
          </Button>
        )}
      </div>

      {/* 3. Active filter chips bar */}
      {activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-md bg-muted/40 border border-border/60 text-xs">
          <span className="text-[11px] font-medium text-muted-foreground px-1.5">
            Active:
          </span>
          {activeChips.map((chip) => (
            <Badge
              key={chip.id}
              variant="secondary"
              className="flex items-center gap-1 py-0.5 px-2 font-normal text-xs bg-background border border-border"
            >
              <span className="text-muted-foreground font-semibold text-[10px]">
                {chip.label}:
              </span>
              <span className="font-medium text-foreground">{chip.value}</span>
              <button
                onClick={() => handleRemoveFilter(chip.key)}
                className="ml-1 text-muted-foreground hover:text-threat transition-colors"
                aria-label={`Remove filter ${chip.label}`}
              >
                <X className="w-3 h-3" />
              </button>
            </Badge>
          ))}
          <button
            onClick={onReset}
            className="text-[11px] font-medium text-muted-foreground hover:text-foreground ml-auto px-1.5 transition-colors"
          >
            Clear all
          </button>
        </div>
      )}
    </div>
  );
};

export default CasesFilters;
