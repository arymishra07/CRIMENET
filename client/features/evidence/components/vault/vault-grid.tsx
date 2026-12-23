"use client";

import { humanise } from "@/features/cases/lib/format";
import React from "react";
import { Card, CardContent } from "@/components/ui/card";
import { ClassificationBadge, ClassificationType } from "@/components/sentinel/core/classification-badge";
import { StatusPill, StatusVariant } from "@/components/sentinel/core/status-pill";
import { ShieldAlert, FileText, Image as ImageIcon, Video, Music } from "lucide-react";
import { motion } from "motion/react";
import type { WhatFile } from "../../api/what-file";

export interface EvidenceItem {
  id: string;
  title: string;
  sourceType: "DOCUMENT" | "IMAGE" | "VIDEO" | "AUDIO";
  classification: ClassificationType | null;
  status: StatusVariant;
  statusLabel: string;
  quarantine: boolean;
  uploadedAt: string;
  what?: WhatFile;
}

export interface VaultGridProps {
  data: EvidenceItem[];
  onItemClick?: (item: EvidenceItem) => void;
}

export const SourceIcon = ({ type, className }: { type: EvidenceItem["sourceType"]; className?: string }) => {
  switch (type) {
    case "DOCUMENT":
      return <FileText className={className} />;
    case "IMAGE":
      return <ImageIcon className={className} />;
    case "VIDEO":
      return <Video className={className} />;
    case "AUDIO":
      return <Music className={className} />;
    default:
      return <FileText className={className} />;
  }
};

export const VaultGrid: React.FC<VaultGridProps> = ({ data, onItemClick }) => {
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 p-4">
      {data.map((item) => {
        return (
          <motion.div
            key={item.id}
            layout
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.2 }}
          >
            <Card 
              className={`relative cursor-pointer overflow-hidden border transition-colors hover:border-primary/60 ${item.quarantine ? "ring-2 ring-threat/50" : ""}`}
              onClick={() => onItemClick?.(item)}
            >
              {item.quarantine && (
                <div className="absolute top-2 right-2 z-10">
                  <div className="bg-threat/90 text-threat-foreground p-1.5 rounded-full backdrop-blur-sm shadow-sm" title="Quarantined">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                </div>
              )}

              <CardContent className="p-0 relative aspect-square bg-muted/20 flex items-center justify-center overflow-hidden">
                <SourceIcon type={item.sourceType} className="w-10 h-10 text-muted-foreground" />

                {/* Source Type Chip */}
                <div className="absolute bottom-2 left-2 z-10 flex items-center gap-1.5 bg-background/90 backdrop-blur text-foreground px-2 py-1 rounded-md text-xs font-medium shadow-sm border border-border/50">
                  <SourceIcon type={item.sourceType} className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>{humanise(item.sourceType)}</span>
                </div>
              </CardContent>

              <div className="p-3 bg-card border-t flex flex-col gap-2">
                <h3 className="font-semibold text-sm truncate" title={item.title}>
                  {/* The click reaches the card; the button makes the file reachable by keyboard. */}
                  <button type="button" className="max-w-full truncate text-left hover:underline" aria-label={`Open ${item.title}`}>
                    {item.title}
                  </button>
                </h3>
                <div className="flex items-center justify-between mt-1">
                  {item.classification ? <ClassificationBadge level={item.classification} /> : <span />}
                  <StatusPill status={item.status} label={humanise(item.statusLabel)} />
                </div>
              </div>
            </Card>
          </motion.div>
        );
      })}
    </div>
  );
};