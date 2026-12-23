"use client";

import React from "react";
import { motion } from "motion/react";
import {
  FileText,
  PhoneCall,
  Network,
  PlusCircle,
  RotateCcw,
  ShieldCheck,
  Search,
  ArrowRight,
  FolderOpen,
} from "lucide-react";
import { Button } from "@/components/ui/button";

export interface CasesEmptyStateProps {
  type?: "no-cases" | "no-filter-match" | "onboarding";
  onResetFilters?: () => void;
  onCreateCase?: () => void;
  searchQuery?: string;
  className?: string;
}

export const CasesEmptyState: React.FC<CasesEmptyStateProps> = ({
  type = "no-cases",
  onResetFilters,
  onCreateCase,
  searchQuery,
  className = "",
}) => {
  if (type === "no-filter-match") {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className={`flex flex-col items-center justify-center p-12 text-center border-2 border-dashed border-border rounded-xl bg-card/40 ${className}`}
      >
        <div className="p-4 rounded-full bg-muted/60 text-muted-foreground mb-4">
          <Search className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-semibold text-foreground mb-1">
          No matching cases found
        </h3>
        <p className="text-sm text-muted-foreground max-w-md mb-6">
          {searchQuery
            ? `No investigation records matched "${searchQuery}". Check for typos or broaden your filter criteria.`
            : "No investigation records match your current filter selection. Try resetting filters or switching saved views."}
        </p>
        {onResetFilters && (
          <Button
            variant="outline"
            size="sm"
            onClick={onResetFilters}
            className="flex items-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            Reset All Filters
          </Button>
        )}
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={`flex flex-col items-center justify-center p-8 md:p-12 text-center border border-border rounded-xl bg-card/60 shadow-xs ${className}`}
    >
      <div className="p-4 rounded-2xl bg-primary/10 text-primary mb-5 ring-8 ring-primary/5">
        <FolderOpen className="w-10 h-10" />
      </div>

      <h2 className="text-xl md:text-2xl font-bold tracking-tight text-foreground mb-2">
        Investigation Workbench Ready
      </h2>
      <p className="text-sm text-muted-foreground max-w-lg mb-8 leading-relaxed">
        There are no cases your account can open yet. Follow the standard evidentiary workflow to initialize a case workspace and unlock AI link analysis.
      </p>

      {/* Guided Onboarding Steps: FIR first, then CDR, then Graph */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 w-full max-w-3xl mb-8 text-left">
        {/* Step 1 */}
        <div className="flex flex-col p-4 rounded-lg border border-border/80 bg-background/80 hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between mb-3">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-primary text-primary-foreground text-xs font-bold">
              1
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-primary/10 text-primary font-semibold">
              Primary Anchor
            </span>
          </div>
          <div className="flex items-center gap-2 font-medium text-foreground mb-1">
            <FileText className="w-4 h-4 text-primary shrink-0" />
            <h4 className="text-sm">Upload FIR First</h4>
          </div>
          <p className="text-xs text-muted-foreground leading-normal mt-1">
            Register the FIR number, sections, and ingest the digital First Information Report to establish the primary case entity.
          </p>
        </div>

        {/* Step 2 */}
        <div className="flex flex-col p-4 rounded-lg border border-border/80 bg-background/80 hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between mb-3">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-secondary text-secondary-foreground text-xs font-bold">
              2
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-secondary text-secondary-foreground font-semibold">
              Telephony & Logs
            </span>
          </div>
          <div className="flex items-center gap-2 font-medium text-foreground mb-1">
            <PhoneCall className="w-4 h-4 text-blue-500 shrink-0" />
            <h4 className="text-sm">Then Ingest CDR</h4>
          </div>
          <p className="text-xs text-muted-foreground leading-normal mt-1">
            Upload Call Detail Records and tower dumps. The pipeline extracts IMEI, IMSI, and tower azimuths into the case ledger.
          </p>
        </div>

        {/* Step 3 */}
        <div className="flex flex-col p-4 rounded-lg border border-border/80 bg-background/80 hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between mb-3">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-secondary text-secondary-foreground text-xs font-bold">
              3
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-verified/10 text-verified font-semibold">
              Graph Intel
            </span>
          </div>
          <div className="flex items-center gap-2 font-medium text-foreground mb-1">
            <Network className="w-4 h-4 text-emerald-500 shrink-0" />
            <h4 className="text-sm">Analyze Links</h4>
          </div>
          <p className="text-xs text-muted-foreground leading-normal mt-1">
            Neo4j graph analysis clusters suspect co-occurrences, financial trails, and unmasks cross-case linkages.
          </p>
        </div>
      </div>

      {/* Primary Action Button */}
      <div className="flex flex-col sm:flex-row items-center gap-3">
        <Button
          onClick={() => {
            if (onCreateCase) onCreateCase();
            else window.location.href = "/cases/new";
          }}
          className="flex items-center gap-2 px-5 py-2"
        >
          <PlusCircle className="w-4 h-4" />
          Register New Case
        </Button>

        {onResetFilters && (
          <Button variant="outline" onClick={onResetFilters} className="flex items-center gap-2">
            <RotateCcw className="w-4 h-4" />
            Reset View
          </Button>
        )}
      </div>

      <div className="mt-8 flex items-center gap-2 text-[11px] text-muted-foreground font-mono">
        <ShieldCheck className="w-3.5 h-3.5 text-verified" />
        <span>Evidence chain-of-custody, BNS legal tagging, and immutable audit logs active</span>
      </div>
    </motion.div>
  );
};

export default CasesEmptyState;
