"use client";

import React, { useMemo } from "react";
import { CustodyTimeline, TimelineEvent } from "@/components/sentinel/core/custody-timeline";
import { EvidenceItem } from "./vault-grid";
import { Card, CardContent } from "@/components/ui/card";

export interface VaultTimelineProps {
  data: EvidenceItem[];
  }

export const VaultTimeline: React.FC<VaultTimelineProps> = ({ 
  data
}) => {
  const events = useMemo<TimelineEvent[]>(() => {
    // Sort items by chosen date field descending
    const sorted = [...data].sort(
      (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
    );

    return sorted.map((item) => {
      const dateStr = new Date(item.uploadedAt).toLocaleString();
      const action = "Evidence Uploaded";
      
      return {
        id: item.id,
        timestamp: dateStr,
        action: action,
        details: `Evidence: ${item.title} ${item.classification ? `[${item.classification}] ` : ''}- ${item.sourceType}`,
      };
    });
  }, [data]);

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center p-8 text-muted-foreground h-full">
        No evidence available for timeline view.
      </div>
    );
  }

  return (
    <div className="p-6 h-full overflow-y-auto">
      <Card className="max-w-2xl mx-auto shadow-none border-none bg-transparent">
        <CardContent className="pt-6">
          <CustodyTimeline events={events} />
        </CardContent>
      </Card>
    </div>
  );
};
