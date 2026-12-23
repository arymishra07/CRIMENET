import React from 'react';
import { FileCheck2, Layers, Archive, Scale } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { LedgerCategory, LedgerRow } from './types';

export function formatIST(isoDateString?: string): string {
  if (!isoDateString) return '—';
  const date = new Date(isoDateString);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })} IST`;
}

export function truncateHash(hash?: string, chars = 6): string {
  if (!hash) return '—';
  if (hash.length <= chars * 2) return hash;
  return `${hash.slice(0, chars)}...${hash.slice(-chars)}`;
}

/** 'EvidenceFile' and 'access_request_item' are table names; say them as words. */
export function recordName(type: string): string {
  const words = type.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const CATEGORIES: Record<LedgerCategory, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  evidence: { label: 'Evidence', icon: FileCheck2 },
  checkpoint: { label: 'Checkpoint', icon: Layers },
  export: { label: 'Export', icon: Archive },
  warrant: { label: 'Warrant', icon: Scale },
};

export function CategoryBadge({ category }: { category: LedgerCategory }) {
  const { label, icon: Icon } = CATEGORIES[category];
  return (
    <Badge variant="outline" className="gap-1 text-[11px] font-medium">
      <Icon className="w-3 h-3" /> {label}
    </Badge>
  );
}

function categoryOf(type: string): LedgerCategory {
  if (type.startsWith('WARRANT')) return 'warrant';
  if (type.includes('EXPORT')) return 'export';
  if (type.includes('BATCH') || type.includes('SNAPSHOT') || type.includes('CHECKPOINT')) return 'checkpoint';
  return 'evidence';
}

/** Database column names in, one shape out. Nothing is filled in that the ledger did not send. */
export function toLedgerRows(body: unknown): LedgerRow[] {
  const rows = (body as { transactions?: Record<string, unknown>[] } | null)?.transactions ?? [];
  const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));
  return rows
    .map((tx) => {
      const type = text(tx.type ?? tx.resource_type);
      return {
        seq: Number(tx.seq),
        id: text(tx.id),
        type,
        category: categoryOf(type),
        resourceType: text(tx.resource_type ?? tx.resourceType),
        resourceId: text(tx.resource_id ?? tx.resourceId) || null,
        payloadHash: text(tx.payload_hash ?? tx.payloadHash),
        entryHash: text(tx.entry_hash ?? tx.entryHash),
        createdAt: text(tx.created_at ?? tx.createdAt),
      };
    })
    .sort((a, b) => b.seq - a.seq);
}
