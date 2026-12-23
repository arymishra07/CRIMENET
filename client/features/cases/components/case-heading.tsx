'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Check, ChevronRight, Copy, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useCaseOverview } from '../api/case-overview';
import { firLabel, humanise } from '../lib/format';

export interface CaseHeadingProps {
  id: string;
  firNumber?: string | null;
  firYear?: number | null;
  status: string;
  classification?: string | null;
  legalHold?: boolean;
  children?: ReactNode;
}

/** Which case this is, as on the front of its folder: number, offence, station, and what holds for all of it. */
export function CaseHeading({ id, firNumber, firYear, status, classification, legalHold, children }: CaseHeadingProps) {
  const [copied, setCopied] = useState(false);
  const overview = useCaseOverview(id).data;
  const details = overview?.case;
  const hidden = overview?.people?.protectedCount ?? 0;
  const name = firNumber ? firLabel(firNumber, firYear) : id;
  const station = details?.policeStation;

  return (
    <header className="space-y-3">
      <nav aria-label="Where you are" className="flex items-center gap-1 text-[13px] leading-[18px] text-muted-foreground">
        <Link href="/cases" className="hover:text-foreground hover:underline">Cases</Link>
        <ChevronRight className="size-3.5" aria-hidden="true" />
        <span aria-current="page" className="truncate">{name}</span>
      </nav>
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="text-[26px] font-semibold leading-8 tracking-tight">{name}</h1>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={copied ? 'FIR number copied' : 'Copy FIR number'}
              title={copied ? 'Copied' : 'Copy FIR number'}
              onClick={() => {
                void navigator.clipboard.writeText(firLabel(firNumber || id, firYear)).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                });
              }}
            >
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            </Button>
            <Badge variant="outline">{humanise(status)}</Badge>
            {classification && <Badge variant="secondary">{humanise(classification)}</Badge>}
            {legalHold && <Badge variant="destructive">Legal hold</Badge>}
            {hidden > 0 && (
              <Badge variant="outline" className="gap-1 text-threat">
                <ShieldAlert className="size-3" aria-hidden="true" />
                {hidden === 1 ? '1 person protected' : `${hidden} people protected`}
              </Badge>
            )}
          </div>
          {details && (
            <p className="mt-1 text-[15px] leading-[23px] text-muted-foreground">
              <span className="font-medium text-foreground">{humanise(details.offenseType)}</span>
              {station && `, ${station.name}, ${station.district}`}
            </p>
          )}
        </div>
        {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
      </div>
    </header>
  );
}
