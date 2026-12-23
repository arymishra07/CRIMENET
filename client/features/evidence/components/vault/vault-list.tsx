"use client";

import { humanise } from "@/features/cases/lib/format";
import React, { useMemo } from "react";
import { DataTable } from "@/components/sentinel/core/data-table";
import { ClassificationBadge } from "@/components/sentinel/core/classification-badge";
import { StatusPill } from "@/components/sentinel/core/status-pill";
import { ShieldAlert, FileText, Image as ImageIcon, Video, Music } from "lucide-react";
import { ColumnDef } from "@tanstack/react-table";
import { EvidenceItem } from "./vault-grid";

export interface VaultListProps {
  data: EvidenceItem[];
  onItemClick?: (item: EvidenceItem) => void;
}

const SourceIcon = ({ type, className }: { type: EvidenceItem["sourceType"]; className?: string }) => {
  switch (type) {
    case "DOCUMENT": return <FileText className={className} />;
    case "IMAGE": return <ImageIcon className={className} />;
    case "VIDEO": return <Video className={className} />;
    case "AUDIO": return <Music className={className} />;
    default: return <FileText className={className} />;
  }
};

export const VaultList: React.FC<VaultListProps> = ({ data, onItemClick }) => {
  const columns: any[] = useMemo(() => [
    {
      accessorKey: "title",
      header: "File",
      cell: ({ row }: any) => {
        const item = row.original;
        return (
          <div className="flex items-center gap-3">
            <div className="flex flex-col max-w-[200px] sm:max-w-[300px]">
              <button type="button" className="truncate text-left font-medium hover:underline" aria-label={`Open ${item.title}`}>{item.title}</button>
              <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                <SourceIcon type={item.sourceType} className="w-3 h-3" />
                <span>{humanise(item.sourceType)}</span>
              </div>
            </div>
          </div>
        );
      },
    },
    {
      accessorKey: "classification",
      header: "Classification",
      cell: ({ row }: any) => (row.original.classification ? <ClassificationBadge level={row.original.classification} /> : '—')
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }: any) => <StatusPill status={row.original.status} label={humanise(row.original.statusLabel)} />
    },
    {
      id: "indicators",
      header: "Quarantine",
      cell: ({ row }: any) => {
        const item = row.original;
        return (
          <div className="flex items-center gap-2">
            {item.quarantine && (
              <div className="bg-threat/10 text-threat px-2 py-0.5 rounded flex items-center gap-1 text-xs font-medium">
                <ShieldAlert className="w-3 h-3" />
                <span>Held back</span>
              </div>
            )}
          </div>
        );
      }
    },
    {
      accessorKey: "uploadedAt",
      header: "Uploaded",
      cell: ({ getValue }: any) => {
        const date = new Date(getValue());
        return <span className="text-sm text-muted-foreground">{date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}</span>;
      }
    }
  ].filter((column) => {
    if (column.accessorKey === "classification") return data.some((item) => item.classification);
    if (column.id === "indicators") return data.some((item) => item.quarantine);
    return true;
  }), [data]);

  return (
    <div className="w-full h-full flex flex-col">
      <DataTable 
        data={data} 
        columns={columns} 
        onRowClick={onItemClick} 
        className="flex-1 rounded-none border-0 bg-transparent"
      />
    </div>
  );
};